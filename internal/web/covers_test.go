package web_test

import (
	"net/http"
	"testing"
)

const jpegStart = "\xff\xd8\xff\xe0 cover"

func TestCoversAreLoadedOnceAndKeptOnThePhone(t *testing.T) {
	w, first, second := couple(t)
	w.books.set(func(l *library) {
		l.found["flusskrebse"] = []object{crawdads()}
		l.covers = map[string]string{"/b/id/200-M.jpg": jpegStart}
	})
	first.searchAt("/api/books", "Flusskrebse")
	for _, phone := range []*phone{first, second} {
		response, body := phone.send(http.MethodGet, "/api/covers/200")
		if response.StatusCode != http.StatusOK || body != jpegStart || response.Header.Get("Content-Type") != "image/jpeg" || response.Header.Get("Cache-Control") != "private, max-age=31536000, immutable" {
			t.Errorf("got %d %q %v", response.StatusCode, body, response.Header)
		}
	}
	w.books.set(func(l *library) {
		if l.coverLoads != 1 {
			t.Errorf("loaded the cover %d times, want once", l.coverLoads)
		}
	})
}

func TestMissingCoversAreTriedAgain(t *testing.T) {
	w, first, _ := couple(t)
	w.books.set(func(l *library) {
		l.covers = map[string]string{"/b/id/200-M.jpg": "<html>", "/b/id/201-M.jpg": jpegStart}
		l.coverElsewhere = "https://example.com/cover.jpg"
	})
	for path, want := range map[string]int{"/api/covers/200": http.StatusBadGateway, "/api/covers/202": http.StatusBadGateway, "/api/covers/203": http.StatusBadGateway, "/api/covers/x": http.StatusNotFound, "/api/covers/0": http.StatusNotFound} {
		if response, _ := first.send(http.MethodGet, path); response.StatusCode != want {
			t.Errorf("%s: got %d, want %d", path, response.StatusCode, want)
		}
	}
	w.books.set(func(l *library) { l.covers["/b/id/200-M.jpg"] = jpegStart })
	if response, _ := first.send(http.MethodGet, "/api/covers/200"); response.StatusCode != http.StatusOK {
		t.Errorf("got %d after the cover came back", response.StatusCode)
	}
}

func TestCoversNeedASession(t *testing.T) {
	if response, _ := newWorld(t, alex.email).phone().send(http.MethodGet, "/api/covers/200"); response.StatusCode != http.StatusUnauthorized {
		t.Errorf("got %d, want %d", response.StatusCode, http.StatusUnauthorized)
	}
}
