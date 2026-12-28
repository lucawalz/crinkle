package web_test

import (
	"encoding/json"
	"maps"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
)

const tmdbToken = "test-tmdb-token"

type object = map[string]any

type tmdb struct {
	url string

	mu             sync.Mutex
	found          map[string][]object
	foundInEnglish map[string][]object
	titles         map[string]map[string]object
	searches       []string
	fetches        int
	down           bool
}

func startTMDB(t *testing.T) *tmdb {
	t.Helper()
	m := &tmdb{found: map[string][]object{}, foundInEnglish: map[string][]object{}, titles: map[string]map[string]object{}}
	server := httptest.NewServer(http.HandlerFunc(m.answer))
	t.Cleanup(server.Close)
	m.url = server.URL
	return m
}

func (m *tmdb) set(change func(*tmdb)) {
	m.mu.Lock()
	defer m.mu.Unlock()
	change(m)
}

func (m *tmdb) answer(w http.ResponseWriter, r *http.Request) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.down {
		http.Error(w, "unavailable", http.StatusServiceUnavailable)
		return
	}
	if r.Header.Get("Authorization") != "Bearer "+tmdbToken {
		http.Error(w, `{"status_code":7}`, http.StatusUnauthorized)
		return
	}
	query := r.URL.Query()
	w.Header().Set("Content-Type", "application/json")
	if r.URL.Path == "/search/multi" {
		m.searches = append(m.searches, query.Get("query"))
		results := m.found[query.Get("query")]
		if query.Get("language") == "en-US" {
			results = m.foundInEnglish[query.Get("query")]
		}
		if results == nil {
			results = []object{}
		}
		_ = json.NewEncoder(w).Encode(object{"page": 1, "results": results})
		return
	}
	m.fetches++
	title := m.titles[r.URL.Path][query.Get("language")]
	if title == nil {
		http.Error(w, `{"status_code":34}`, http.StatusNotFound)
		return
	}
	answer := object{}
	for name, value := range title {
		if !slices.Contains([]string{"videos", "credits", "watch/providers"}, name) || strings.Contains(query.Get("append_to_response"), name) {
			answer[name] = value
		}
	}
	_ = json.NewEncoder(w).Encode(answer)
}

func trailer(key string, official bool) object {
	return object{"key": key, "site": "YouTube", "type": "Trailer", "official": official}
}

func moonMovie() map[string]object {
	german := object{
		"id": 11, "title": "Papiermond", "original_title": "Paper Moon", "release_date": "1973-05-09",
		"poster_path": "/moon.jpg", "runtime": 102, "vote_average": 7.7, "vote_count": 900,
		"overview": "Ein Gauner und ein Kind.", "genres": []object{{"id": 35, "name": "Komödie"}},
		"credits": object{"crew": []object{{"name": "Polly Platt", "job": "Production Design"}, {"name": "Peter Bogdanovich", "job": "Director"}}},
		"videos": object{"results": []object{
			{"key": "teaser", "site": "YouTube", "type": "Teaser", "official": true},
			{"key": "elsewhere", "site": "Vimeo", "type": "Trailer", "official": true},
			trailer("copied", false), trailer("deutsch", true),
		}},
	}
	english := maps.Clone(german)
	english["title"], english["poster_path"], english["overview"] = "Paper Moon (US)", "/moon-en.jpg", "A con man and a child."
	english["genres"] = []object{{"id": 35, "name": "Comedy"}}
	english["videos"] = object{"results": []object{trailer("english", false)}}
	return map[string]object{"de-DE": german, "en-US": english}
}

func trainSeries() map[string]object {
	german := object{
		"id": 12, "name": "Nachtzug", "original_name": "Nachtzug", "first_air_date": "2021-02-01", "poster_path": nil,
		"episode_run_time": []int{}, "last_episode_to_air": object{"runtime": 45}, "vote_average": 0, "vote_count": 0,
		"overview": "", "genres": []object{}, "created_by": []object{{"name": "Ada Beispiel"}, {"name": "Ben Muster"}},
		"videos": object{"results": []object{}},
	}
	english := maps.Clone(german)
	english["overview"] = "A train at night."
	english["genres"] = []object{{"id": 18, "name": "Drama"}}
	english["videos"] = object{"results": []object{trailer("train", true)}}
	return map[string]object{"de-DE": german, "en-US": english}
}

func (m *tmdb) stock() {
	m.set(func(m *tmdb) {
		m.titles["/movie/11"] = moonMovie()
		m.titles["/tv/12"] = trainSeries()
	})
}
