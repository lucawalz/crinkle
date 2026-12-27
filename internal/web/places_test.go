package web_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strings"
	"sync"
	"testing"
)

type place struct {
	Name                string
	Latitude, Longitude float64
}

const (
	placesKey = "places-key"
	lakeID    = "ChIJ-lake_1"
)

type foundPlace struct{ ID, Name, Area string }

type located struct {
	place
	GoogleID string
}

type places struct {
	url string

	mu       sync.Mutex
	found    []object
	at       map[string]object
	requests []string
	down     bool
}

func startPlaces(t *testing.T) *places {
	t.Helper()
	p := &places{found: []object{}, at: map[string]object{}}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p.mu.Lock()
		defer p.mu.Unlock()
		var search struct{ Input, LanguageCode string }
		_ = json.NewDecoder(r.Body).Decode(&search)
		p.requests = append(p.requests, strings.TrimSpace(strings.Join([]string{r.Method, r.URL.Path, search.LanguageCode, search.Input}, " ")))
		if r.Header.Get("X-Goog-Api-Key") != placesKey || r.Header.Get("X-Goog-FieldMask") == "" {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		if p.down {
			http.Error(w, "busy", http.StatusTooManyRequests)
			return
		}
		if r.URL.Path == "/v1/places:autocomplete" {
			_ = json.NewEncoder(w).Encode(object{"suggestions": p.found})
			return
		}
		at, known := p.at[strings.TrimPrefix(r.URL.Path, "/v1/places/")]
		if !known {
			http.NotFound(w, r)
			return
		}
		_ = json.NewEncoder(w).Encode(at)
	}))
	t.Cleanup(server.Close)
	p.url = server.URL
	return p
}

func (p *places) set(change func(*places)) {
	p.mu.Lock()
	defer p.mu.Unlock()
	change(p)
}

func (p *phone) searchPlaces(query, language string) (int, []foundPlace) {
	p.t.Helper()
	response, body := p.send(http.MethodGet, "/api/places?"+url.Values{"query": {query}, "language": {language}}.Encode())
	var found []foundPlace
	if response.StatusCode == http.StatusOK {
		if err := json.Unmarshal([]byte(body), &found); err != nil || found == nil {
			p.t.Fatalf("got %q, want a list of places", body)
		}
	}
	return response.StatusCode, found
}

var lake = fields{"name": "Pragser Wildsee", "latitude": 46.6947, "longitude": 12.0858}

func TestPlacesAreFoundWithTheirArea(t *testing.T) {
	w, first, _ := couple(t)
	w.places.set(func(p *places) {
		p.found = []object{
			{"placePrediction": object{"placeId": lakeID, "structuredFormat": object{"mainText": object{"text": "Pragser Wildsee"}, "secondaryText": object{"text": "Prags, Italien"}}}},
			{"placePrediction": object{"placeId": "sea", "structuredFormat": object{"mainText": object{"text": "Nordsee"}}}},
			{"queryPrediction": object{"text": object{"text": "seen"}}},
		}
	})
	want := []foundPlace{{lakeID, "Pragser Wildsee", "Prags, Italien"}, {"sea", "Nordsee", ""}}
	if _, got := first.searchPlaces(" Lago di Braies ", "de"); !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v, want %+v", got, want)
	}
	w.places.set(func(p *places) {
		if want := []string{"POST /v1/places:autocomplete de Lago di Braies"}; !reflect.DeepEqual(p.requests, want) {
			t.Errorf("requested %q, want %q", p.requests, want)
		}
	})
}

func TestFoundPlaceIsLocated(t *testing.T) {
	w, first, _ := couple(t)
	w.places.set(func(p *places) {
		p.at[lakeID] = object{"id": lakeID, "location": object{"latitude": 46.6947, "longitude": 12.0858}}
		p.at["nowhere"] = object{"id": "nowhere"}
	})
	response, body := first.send(http.MethodGet, "/api/places/"+lakeID)
	var got located
	if err := json.Unmarshal([]byte(body), &got); err != nil || response.StatusCode != http.StatusOK {
		t.Fatalf("got %d %q, want a location", response.StatusCode, body)
	}
	if want := (located{place{"", 46.6947, 12.0858}, lakeID}); got != want {
		t.Errorf("got %+v, want %+v", got, want)
	}
	for id, want := range map[string]int{"nowhere": http.StatusBadGateway, "unknown": http.StatusBadGateway, "a%2Fb": http.StatusBadRequest} {
		if response, _ := first.send(http.MethodGet, "/api/places/"+id); response.StatusCode != want {
			t.Errorf("%s: got %d, want %d", id, response.StatusCode, want)
		}
	}
}

func TestGoogleLocationsAreRenewedAndNeverKeptTooLong(t *testing.T) {
	w, first, _ := couple(t)
	stored := func() (at *string) {
		t.Helper()
		if err := w.pool.QueryRow(t.Context(), `SELECT latitude || ' ' || google_place_id FROM notes WHERE id = $1`, firstID).Scan(&at); err != nil {
			t.Fatal(err)
		}
		return at
	}
	check := func(step, want string) {
		t.Helper()
		got := "nothing"
		if at := stored(); at != nil {
			got = *at
		}
		if got != want {
			t.Errorf("%s: got %s, want %s", step, got, want)
		}
	}
	fromGoogle := fields{"name": "See", "latitude": 1, "longitude": 2, "googleId": lakeID}
	if status, body := first.sendJSON(http.MethodPost, "/api/notes", fields{"id": firstID, "jar": "travel", "title": "See", "place": fromGoogle}); status != http.StatusCreated {
		t.Fatalf("got %d %q, want 201", status, body)
	}
	first.addTo("travel", secondID, "Bucht", nil)
	if status, _ := first.sendJSON(http.MethodPatch, "/api/notes/"+secondID, fields{"place": lake}); status != http.StatusOK {
		t.Fatalf("got %d, want 200", status)
	}

	w.places.set(func(p *places) { p.down = true })
	w.wait(24 * day)
	w.refresh()
	w.places.set(func(p *places) {
		if len(p.requests) != 0 {
			t.Errorf("requested %q for a recent place", p.requests)
		}
	})
	if status, _ := first.sendJSON(http.MethodPatch, "/api/notes/"+firstID, fields{"place": fromGoogle}); status != http.StatusOK {
		t.Fatalf("got %d, want 200", status)
	}
	w.wait(2 * day)
	w.refresh()
	check("google is down", "1 "+lakeID)
	w.wait(4 * day)
	w.refresh()
	check("too old, although saved again", "nothing")

	w.places.set(func(p *places) {
		p.down = false
		p.at[lakeID] = object{"id": "moved", "location": object{"latitude": 3, "longitude": 4}}
	})
	w.refresh()
	check("google is back", "3 moved")

	w.wait(26 * day)
	w.refresh()
	check("google no longer knows it", "nothing")
	for _, note := range first.notes() {
		if note.ID == firstID && note.Place != nil || note.ID == secondID && note.Place == nil {
			t.Errorf("%s: got place %+v", note.ID, note.Place)
		}
	}
}

func TestPlaceSearchRefusesNonsenseAndReportsFailures(t *testing.T) {
	w, first, _ := couple(t)
	w.places.set(func(p *places) { p.down = true })
	for query, want := range map[[2]string]int{
		{"See", "de"}:                    http.StatusBadGateway,
		{" ", "de"}:                      http.StatusOK,
		{"See", "xx"}:                    http.StatusBadRequest,
		{strings.Repeat("a", 201), "de"}: http.StatusRequestEntityTooLarge,
	} {
		if status, _ := first.searchPlaces(query[0], query[1]); status != want {
			t.Errorf("%.10q in %s: got %d, want %d", query[0], query[1], status, want)
		}
	}
}

func TestPlaceIsAddedChangedAndRemoved(t *testing.T) {
	_, first, second := couple(t)
	for jar, id := range map[string]string{"food": firstID, "tours": secondID, "travel": thirdID, "activities": "3f1b1c52-6a0e-4a57-9d0e-2f6a8f0f0009"} {
		if status, body := first.sendJSON(http.MethodPost, "/api/notes", fields{"id": id, "jar": jar, "title": jar, "place": lake}); status != http.StatusCreated {
			t.Errorf("%s: got %d %q, want 201", jar, status, body)
		}
	}
	placeOf := func() *place {
		for _, note := range second.notes() {
			if note.ID == firstID {
				return note.Place
			}
		}
		return nil
	}
	steps := []struct {
		change fields
		want   *place
	}{
		{fields{"title": "Lokal"}, &place{"Pragser Wildsee", 46.6947, 12.0858}},
		{fields{"place": fields{"name": "Bucht", "latitude": 0, "longitude": -180}}, &place{"Bucht", 0, -180}},
		{fields{"noPlace": true}, nil},
	}
	for _, step := range steps {
		if status, body := second.sendJSON(http.MethodPatch, "/api/notes/"+firstID, step.change); status != http.StatusOK {
			t.Fatalf("%v: got %d %q, want 200", step.change, status, body)
		}
		if got := placeOf(); !reflect.DeepEqual(got, step.want) {
			t.Errorf("%v: got %+v, want %+v", step.change, got, step.want)
		}
	}
}

func TestImpossiblePlacesAreRefused(t *testing.T) {
	_, first, _ := couple(t)
	first.addTo("food", secondID, "Lokal", nil)
	at := func(latitude, longitude any) fields {
		return fields{"name": "x", "latitude": latitude, "longitude": longitude}
	}
	for name, refused := range map[string]struct {
		jar   string
		place fields
		want  int
	}{
		"too far north": {"food", at(90.01, 0), http.StatusBadRequest},
		"too far south": {"food", at(-90.01, 0), http.StatusBadRequest},
		"too far east":  {"food", at(0, 180.01), http.StatusBadRequest},
		"too far west":  {"food", at(0, -180.01), http.StatusBadRequest},
		"no latitude":   {"food", fields{"name": "x", "longitude": 1}, http.StatusBadRequest},
		"no longitude":  {"food", fields{"name": "x", "latitude": 1}, http.StatusBadRequest},
		"no name":       {"food", fields{"name": " ", "latitude": 1, "longitude": 1}, http.StatusBadRequest},
		"long name":     {"food", fields{"name": strings.Repeat("a", 201), "latitude": 1, "longitude": 1}, http.StatusRequestEntityTooLarge},
		"no google ID":  {"food", fields{"name": "x", "latitude": 1, "longitude": 1, "googleId": "a/b"}, http.StatusBadRequest},
		"movie":         {"movies", lake, http.StatusBadRequest},
		"recipe":        {"cooking", lake, http.StatusBadRequest},
	} {
		if status, _ := first.sendJSON(http.MethodPost, "/api/notes", fields{"id": firstID, "jar": refused.jar, "title": name, "place": refused.place}); status != refused.want {
			t.Errorf("%s: got %d, want %d", name, status, refused.want)
		}
	}
	for _, change := range []fields{{"place": at(91, 0)}, {"place": lake, "noPlace": true}} {
		if status, _ := first.sendJSON(http.MethodPatch, "/api/notes/"+secondID, change); status != http.StatusBadRequest {
			t.Errorf("%v: got %d, want 400", change, status)
		}
	}
}
