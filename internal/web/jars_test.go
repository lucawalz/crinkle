package web_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

var allJars = []string{"movies", "books", "activities", "cooking", "food", "tours", "travel"}

func (p *phone) addTo(jar, id, title string, more fields) (int, string) {
	p.t.Helper()
	content := fields{"id": id, "jar": jar, "title": title}
	for name, value := range more {
		content[name] = value
	}
	return p.sendJSON(http.MethodPost, "/api/notes", content)
}

func TestEveryJarWorksOnItsOwn(t *testing.T) {
	_, first, second := couple(t)
	ids := map[string]string{}
	for i, jar := range allJars {
		ids[jar] = fmt.Sprintf("3f1b1c52-6a0e-4a57-9d0e-2f6a8f0f1%03d", i)
		if status, body := first.addTo(jar, ids[jar], "Papiermond", nil); status != http.StatusCreated {
			t.Fatalf("%s: got %d %q, want 201", jar, status, body)
		}
	}
	for _, jar := range allJars {
		response, body := second.send(http.MethodPost, "/api/jars/"+jar+"/draw")
		var drawn note
		if err := json.Unmarshal([]byte(body), &drawn); err != nil || response.StatusCode != http.StatusOK || drawn.ID != ids[jar] {
			t.Errorf("drawing from %s while others are open: got %d %q", jar, response.StatusCode, body)
		}
	}
	for _, jar := range allJars {
		first.mustSettle(ids[jar], "done")
	}
}

func TestARecipeKeepsItsLines(t *testing.T) {
	_, first, second := couple(t)
	recipe := strings.Repeat("200 g Mehl\n\n  1. Rühren\t\n", 700)
	if status, body := first.addTo("cooking", firstID, "Omas Pfannkuchen", fields{"text": recipe}); status != http.StatusCreated {
		t.Fatalf("got %d %q, want 201", status, body)
	}
	if got := second.wantOnlyNote("Omas Pfannkuchen"); got.Text != recipe {
		t.Errorf("the recipe changed: got %d characters, want %d", len(got.Text), len(recipe))
	}
}

func TestOnlyMoviesTakeATitleMatch(t *testing.T) {
	w, first, _ := couple(t)
	w.tmdb.stock()
	for _, jar := range allJars[1:] {
		if status, body := first.addTo(jar, firstID, "Papiermond", fields{"match": moonMatch}); status != http.StatusBadRequest {
			t.Errorf("adding to %s: got %d %q, want 400", jar, status, body)
		}
	}
	first.addTo("cooking", firstID, "Papiermond", nil)
	if status, body := first.sendJSON(http.MethodPatch, "/api/notes/"+firstID, fields{"match": moonMatch}); status != http.StatusBadRequest {
		t.Errorf("matching a recipe: got %d %q, want 400", status, body)
	}
}
