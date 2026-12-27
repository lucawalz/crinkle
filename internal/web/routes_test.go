package web_test

import (
	"net/http"
	"reflect"
	"slices"
	"testing"
)

type line = [][]float64

func (p *phone) routeOf(id string) []line {
	p.t.Helper()
	for _, note := range p.notes() {
		if note.ID == id {
			return note.Route
		}
	}
	p.t.Fatalf("no note %s", id)
	return nil
}

func TestRouteOfATourIsAddedReplacedAndRemoved(t *testing.T) {
	_, first, second := couple(t)
	halves := []line{{{12.08, 46.69}, {12.09, 46.7}}, {{12.1, 46.71}, {12.11, 46.72}, {12.12, 46.7}}}
	if status, body := first.sendJSON(http.MethodPost, "/api/notes", fields{"id": firstID, "jar": "tours", "title": "Seerunde", "route": halves}); status != http.StatusCreated {
		t.Fatalf("got %d %q, want 201", status, body)
	}
	first.addTo("tours", secondID, "Ohne Datei", nil)
	if got := second.routeOf(secondID); got != nil {
		t.Errorf("a tour without a file has the route %v", got)
	}
	other := []line{{{-180, -90}, {180, 90}}}
	for _, step := range []struct {
		change fields
		want   []line
	}{
		{fields{"title": "Runde"}, halves},
		{fields{"route": other}, other},
		{fields{"noRoute": true}, nil},
	} {
		if status, body := second.sendJSON(http.MethodPatch, "/api/notes/"+firstID, step.change); status != http.StatusOK {
			t.Fatalf("%v: got %d %q, want 200", step.change, status, body)
		}
		if got := first.routeOf(firstID); !reflect.DeepEqual(got, step.want) {
			t.Errorf("%v: got %v, want %v", step.change, got, step.want)
		}
	}
}

func TestOnlySimplifiedRoutesOfToursAreStored(t *testing.T) {
	_, first, _ := couple(t)
	first.addTo("tours", secondID, "Seerunde", nil)
	short := line{{12.08, 46.69}, {12.09, 46.7}}
	for name, refused := range map[string]struct {
		jar   string
		route any
		want  int
	}{
		"other jar":         {"travel", []line{short}, http.StatusBadRequest},
		"no line":           {"tours", []line{}, http.StatusBadRequest},
		"empty line":        {"tours", []line{short, {}}, http.StatusBadRequest},
		"single point":      {"tours", []line{{{12, 46}}}, http.StatusBadRequest},
		"no latitude":       {"tours", []line{{{12, 46}, {12}}}, http.StatusBadRequest},
		"with a time":       {"tours", []line{{{12, 46, 1766860000}, {12, 47, 1766860001}}}, http.StatusBadRequest},
		"too far north":     {"tours", []line{{{12, 46}, {12, 90.01}}}, http.StatusBadRequest},
		"too far west":      {"tours", []line{{{12, 46}, {-180.01, 46}}}, http.StatusBadRequest},
		"words":             {"tours", "GPX", http.StatusBadRequest},
		"not simplified":    {"tours", []line{slices.Repeat(short, 501)}, http.StatusRequestEntityTooLarge},
		"many short pieces": {"tours", slices.Repeat([]line{short}, 501), http.StatusRequestEntityTooLarge},
	} {
		if status, _ := first.sendJSON(http.MethodPost, "/api/notes", fields{"id": firstID, "jar": refused.jar, "title": name, "route": refused.route}); status != refused.want {
			t.Errorf("%s: got %d, want %d", name, status, refused.want)
		}
	}
	if status, _ := first.sendJSON(http.MethodPatch, "/api/notes/"+secondID, fields{"route": []line{short}, "noRoute": true}); status != http.StatusBadRequest {
		t.Errorf("a route both set and removed: got %d, want 400", status)
	}
	if status, _ := first.sendJSON(http.MethodPatch, "/api/notes/"+secondID, fields{"route": slices.Repeat([]line{short}, 500)}); status != http.StatusOK {
		t.Errorf("a route of 1000 points: got %d, want 200", status)
	}
}
