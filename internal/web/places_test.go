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

type foundPlace struct {
	place
	Town, Country string
}

type photon struct {
	url string

	mu       sync.Mutex
	found    []object
	searches []string
	down     bool
}

func startPhoton(t *testing.T) *photon {
	t.Helper()
	p := &photon{found: []object{}}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p.mu.Lock()
		defer p.mu.Unlock()
		p.searches = append(p.searches, r.URL.Path+" "+r.URL.Query().Get("lang")+" "+r.URL.Query().Get("q"))
		if p.down {
			http.Error(w, "busy", http.StatusTooManyRequests)
			return
		}
		_ = json.NewEncoder(w).Encode(object{"type": "FeatureCollection", "features": p.found})
	}))
	t.Cleanup(server.Close)
	p.url = server.URL
	return p
}

func (p *photon) set(change func(*photon)) {
	p.mu.Lock()
	defer p.mu.Unlock()
	change(p)
}

func feature(longitude, latitude float64, properties object) object {
	return object{"type": "Feature", "geometry": object{"type": "Point", "coordinates": []float64{longitude, latitude}}, "properties": properties}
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

func TestPlacesAreFoundWithTownAndCountry(t *testing.T) {
	w, first, second := couple(t)
	w.photon.set(func(p *photon) {
		p.found = []object{
			feature(12.0858, 46.6947, object{"name": "Pragser Wildsee", "city": "Prags", "county": "Bozen", "country": "Italien"}),
			feature(12.0858, 46.6947, object{"name": "Pragser Wildsee", "city": "Prags", "country": "Italien"}),
			feature(8.69, 49.41, object{"street": "Hauptstraße", "housenumber": "5", "state": "Baden-Württemberg", "country": "Deutschland"}),
			feature(8, 49, object{"country": "Deutschland"}),
			feature(8, 91, object{"name": "Nirgendwo"}),
		}
	})
	want := []foundPlace{
		{place{"Pragser Wildsee", 46.6947, 12.0858}, "Prags", "Italien"},
		{place{"Hauptstraße 5", 49.41, 8.69}, "Baden-Württemberg", "Deutschland"},
	}
	for _, phone := range []*phone{first, second} {
		if _, got := phone.searchPlaces(" Lago di Braies ", "de"); !reflect.DeepEqual(got, want) {
			t.Errorf("got %+v, want %+v", got, want)
		}
	}
	first.searchPlaces("lago di braies", "en")
	w.photon.set(func(p *photon) {
		if want := []string{"/api de lago di braies", "/api en lago di braies"}; !reflect.DeepEqual(p.searches, want) {
			t.Errorf("searched for %q, want %q", p.searches, want)
		}
	})
}

func TestPlaceSearchRefusesNonsenseAndReportsFailures(t *testing.T) {
	w, first, _ := couple(t)
	w.photon.set(func(p *photon) { p.down = true })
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
	w.photon.set(func(p *photon) { p.down = false })
	if status, _ := first.searchPlaces("See", "de"); status != http.StatusOK {
		t.Errorf("a failed search was remembered: got %d, want 200", status)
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
