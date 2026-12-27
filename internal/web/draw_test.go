package web_test

import (
	"encoding/json"
	"net/http"
	"net/url"
	"sync"
	"testing"
)

const drawMovies = "/api/jars/movies/draw"

func (p *phone) draw() note {
	p.t.Helper()
	response, body := p.send(http.MethodPost, drawMovies)
	var drawn note
	if err := json.Unmarshal([]byte(body), &drawn); response.StatusCode != http.StatusOK || err != nil || drawn.State != "open" {
		p.t.Fatalf("got %d %q, want an open note", response.StatusCode, body)
	}
	return drawn
}

func (p *phone) settle(id, state string) (int, string) {
	p.t.Helper()
	seen := "jar"
	for _, note := range p.notes() {
		if note.ID == id {
			seen = note.State
		}
	}
	return p.settleFrom(id, seen, state)
}

func (p *phone) settleFrom(id, seen, state string) (int, string) {
	p.t.Helper()
	return p.sendJSON(http.MethodPut, "/api/notes/"+id+"/state", fields{"from": seen, "state": state})
}

func (p *phone) mustSettle(id, state string) {
	p.t.Helper()
	if status, body := p.settle(id, state); status != http.StatusOK {
		p.t.Fatalf("settling as %s: got %d %q, want 200", state, status, body)
	}
}

func TestEveryNoteInTheJarHasTheSameChance(t *testing.T) {
	w, first, second := couple(t)
	first.mustAdd(firstID, "Papiermond")
	second.mustAdd(secondID, "Nachtzug")
	first.mustAdd(thirdID, "Die Inselärztin")
	drawn := map[string]int{}
	for choice := range 3 {
		w.random = func(n int) int {
			if n != 3 {
				t.Errorf("picked among %d notes, want 3", n)
			}
			return choice
		}
		picked := first.draw()
		drawn[picked.ID]++
		first.mustSettle(picked.ID, "jar")
		w.wait(day)
	}
	if len(drawn) != 3 {
		t.Errorf("three equally likely choices gave %v, want each note once", drawn)
	}
}

func TestADrawPrefersNotesOfTheWantedAuthor(t *testing.T) {
	w, first, second := couple(t)
	first.mustAdd(firstID, "Papiermond")
	second.mustAdd(secondID, "Nachtzug")
	author := first.noteWith(secondID).Author
	w.random = func(n int) int {
		if n != 1 {
			t.Errorf("picked among %d notes, want only the one by %s", n, author)
		}
		return 0
	}
	for _, want := range []string{secondID, firstID} {
		response, body := first.send(http.MethodPost, drawMovies+"?"+url.Values{"author": {author}}.Encode())
		var drawn note
		if err := json.Unmarshal([]byte(body), &drawn); err != nil || drawn.ID != want {
			t.Fatalf("got %d %q, want note %s", response.StatusCode, body, want)
		}
		first.mustSettle(want, "done")
	}
}

func TestDoneAndBinnedNotesAreNotDrawn(t *testing.T) {
	_, first, _ := couple(t)
	first.mustAdd(firstID, "Papiermond")
	first.mustAdd(secondID, "Nachtzug")
	first.mustSettle(first.draw().ID, "done")
	first.mustSettle(first.draw().ID, "binned")
	if response, body := first.send(http.MethodPost, drawMovies); response.StatusCode != http.StatusConflict {
		t.Errorf("drawing from an empty jar: got %d %q, want 409", response.StatusCode, body)
	}
}

func TestTheOpenNoteIsSharedUntilItIsSettled(t *testing.T) {
	_, first, second := couple(t)
	first.mustAdd(firstID, "Papiermond")
	first.mustAdd(secondID, "Nachtzug")
	drawn := first.draw()
	if again := second.draw(); again.ID != drawn.ID {
		t.Errorf("the second draw gave %+v, want the open note %+v", again, drawn)
	}
	open := 0
	for _, seen := range second.notes() {
		if seen.State == "open" {
			open++
			if seen.ID != drawn.ID || seen.Author != "Alex" || seen.CreatedAt.IsZero() {
				t.Errorf("got open note %+v, want %+v", seen, drawn)
			}
		}
	}
	if open != 1 {
		t.Errorf("got %d open notes, want 1", open)
	}
	second.mustSettle(drawn.ID, "jar")
	for _, seen := range first.notes() {
		if seen.State != "jar" {
			t.Errorf("after putting back: got %+v, want it in the jar", seen)
		}
	}
}

func TestSimultaneousDrawsGiveBothTheSameNote(t *testing.T) {
	w, first, second := couple(t)
	first.mustAdd(firstID, "Papiermond")
	first.mustAdd(secondID, "Nachtzug")
	var turn sync.Mutex
	next := 0
	bothChose := make(chan struct{})
	w.random = func(n int) int {
		turn.Lock()
		choice := next % n
		next++
		if next == 2 {
			close(bothChose)
		}
		turn.Unlock()
		<-bothChose
		return choice
	}
	var drawn [2]string
	var group sync.WaitGroup
	for i, phone := range []*phone{first, second} {
		group.Go(func() {
			_, body := phone.send(http.MethodPost, drawMovies)
			var got note
			_ = json.Unmarshal([]byte(body), &got)
			drawn[i] = got.ID
		})
	}
	group.Wait()
	if drawn[0] == "" || drawn[0] != drawn[1] {
		t.Errorf("got %v, want the same note twice", drawn)
	}
}

func TestSettledNotesLeaveTheJarAndFreeTheirWording(t *testing.T) {
	for _, outcome := range []string{"done", "binned"} {
		_, first, second := couple(t)
		first.mustAdd(firstID, "Papiermond")
		first.draw()
		status, body := second.add(secondID, "papiermond")
		wantDuplicateOf(t, "Alex", status, body)
		second.mustSettle(firstID, outcome)
		first.wantOnlyNoteIs(outcome)
		second.mustAdd(secondID, "papiermond")
		status, body = first.add(thirdID, "Papiermond")
		wantDuplicateOf(t, "Robin", status, body)
	}
}

func TestOtherChangesOfStateAreRefused(t *testing.T) {
	_, first, _ := couple(t)
	first.mustAdd(firstID, "Papiermond")
	first.mustSettle(firstID, "binned")
	if status, body := first.settle(firstID, "done"); status != http.StatusConflict {
		t.Errorf("from the bin to done: got %d %q, want 409", status, body)
	}
	first.mustSettle(firstID, "jar")
	first.draw()
	for _, state := range []string{"", "lost"} {
		if status, body := first.settle(firstID, state); status != http.StatusBadRequest {
			t.Errorf("to %q: got %d %q, want 400", state, status, body)
		}
	}
	first.mustSettle(firstID, "done")
	first.mustSettle(firstID, "done")
	for _, state := range []string{"jar", "binned"} {
		if status, body := first.settle(firstID, state); status != http.StatusConflict {
			t.Errorf("from done to %s: got %d %q, want 409", state, status, body)
		}
	}
	for _, id := range []string{unknownID, "one"} {
		if status, _ := first.settle(id, "done"); status != http.StatusNotFound {
			t.Errorf("note %s: got %d, want 404", id, status)
		}
	}
	if response, _ := first.send(http.MethodPost, "/api/jars/secrets/draw"); response.StatusCode != http.StatusNotFound {
		t.Errorf("unknown jar: got %d, want 404", response.StatusCode)
	}
}

func TestSimultaneousDrawsOfTheLastNoteBothGetIt(t *testing.T) {
	const rounds = 40
	w, first, second := couple(t)
	first.mustAdd(firstID, "Papiermond")
	for range rounds {
		var group sync.WaitGroup
		var statuses [2]int
		for i, phone := range []*phone{first, second} {
			group.Go(func() {
				response, _ := phone.send(http.MethodPost, drawMovies)
				statuses[i] = response.StatusCode
			})
		}
		group.Wait()
		if statuses != [2]int{http.StatusOK, http.StatusOK} {
			t.Fatalf("got %v, want the note twice", statuses)
		}
		first.mustSettle(firstID, "jar")
		w.wait(day)
	}
}

func TestAStaleScreenDoesNotUndoWhatTheOtherPersonDid(t *testing.T) {
	_, first, second := couple(t)
	first.mustAdd(firstID, "Papiermond")
	for _, test := range []struct{ now, seen, wanted string }{
		{"open", "jar", "done"},
		{"open", "jar", "binned"},
		{"open", "binned", "jar"},
		{"binned", "open", "jar"},
	} {
		if test.now == "open" {
			first.draw()
		} else {
			first.mustSettle(firstID, test.now)
		}
		if status, body := second.settleFrom(firstID, test.seen, test.wanted); status != http.StatusConflict {
			t.Errorf("%+v: got %d %q, want 409", test, status, body)
		}
		first.wantOnlyNoteIs(test.now)
	}
	first.mustSettle(firstID, "jar")
	if status, body := first.settleFrom(firstID, "binned", "jar"); status != http.StatusOK {
		t.Errorf("sending it again: got %d %q, want 200", status, body)
	}
}
