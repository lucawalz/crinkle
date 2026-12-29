package web_test

import (
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"
)

const (
	binLimit  = 30 * day
	tolerance = time.Minute
)

func (p *phone) wantOnlyNoteIs(state string) note {
	p.t.Helper()
	notes := p.notes()
	if len(notes) != 1 || notes[0].State != state {
		p.t.Fatalf("got %+v, want only one note, which is %s", notes, state)
	}
	return notes[0]
}

func (p *phone) comment(id, comment string) (int, string) {
	p.t.Helper()
	return p.sendJSON(http.MethodPatch, "/api/notes/"+id, fields{"comment": comment})
}

func TestADoneNoteBecomesAMemoryWithItsDate(t *testing.T) {
	for _, from := range []string{"jar", "open"} {
		w, first, second := couple(t)
		first.mustAdd(firstID, "Papiermond")
		if from == "open" {
			first.draw()
		}
		if waiting := first.wantOnlyNoteIs(from); waiting.SettledAt != nil {
			t.Errorf("%s: already settled at %s", from, waiting.SettledAt)
		}
		w.wait(3 * day)
		second.mustSettle(firstID, "done")
		doneBy := w.now()
		w.wait(2 * day)
		first.mustSettle(firstID, "done")
		memory := first.wantOnlyNoteIs("done")
		if memory.SettledAt == nil {
			t.Fatalf("%s: got no date in %+v", from, memory)
		}
		if age := doneBy.Sub(*memory.SettledAt); age < 0 || age > tolerance {
			t.Errorf("%s: done at %s, want %s", from, memory.SettledAt, doneBy)
		}
	}
}

func TestEitherPersonWritesTheCommentOfAMemory(t *testing.T) {
	_, first, second := couple(t)
	first.mustAdd(firstID, "Papiermond")
	if status, body := first.comment(firstID, "Zu früh"); status != http.StatusConflict {
		t.Errorf("before it is done: got %d %q, want 409", status, body)
	}
	first.mustSettle(firstID, "done")
	for _, comment := range []string{" Wunderbar,\nnur zu lang 🎬 ", ""} {
		if status, body := second.comment(firstID, comment); status != http.StatusOK {
			t.Fatalf("got %d %q, want 200", status, body)
		}
		if memory := first.wantOnlyNoteIs("done"); memory.Comment != comment || memory.Title != "Papiermond" {
			t.Errorf("got %+v, want the comment %q", memory, comment)
		}
	}
	for comment, want := range map[string]int{
		strings.Repeat("ä", 1_000): http.StatusOK,
		strings.Repeat("ä", 1_001): http.StatusRequestEntityTooLarge,
		"a\x00b":                   http.StatusBadRequest,
	} {
		if status, body := first.comment(firstID, comment); status != want {
			t.Errorf("a comment of %d bytes: got %d %q, want %d", len(comment), status, body, want)
		}
	}
}

func TestDoingAFreshCopyAddsAnotherMemory(t *testing.T) {
	_, first, _ := couple(t)
	for _, id := range []string{firstID, secondID} {
		first.mustAdd(id, "Papiermond")
		first.mustSettle(id, "done")
	}
	notes := first.notes()
	if len(notes) != 2 || notes[0].State != "done" || notes[1].State != "done" {
		t.Errorf("got %+v, want two memories", notes)
	}
}

func TestAMemoryGoesBackInTheJarAndKeepsItsCommentAndPhotos(t *testing.T) {
	_, first, second := memoryOfTwo(t)
	first.comment(firstID, "Wunderbar")
	first.mustUpload(firstID, firstPhoto, jpegOf(t, photoWidth, photoHeight))
	second.mustSettle(firstID, "jar")
	if waiting := first.wantOnlyNoteIs("jar"); waiting.SettledAt != nil || waiting.Author != "Alex" {
		t.Errorf("got %+v, want it back as it was", waiting)
	}
	if drawn := first.draw(); drawn.ID != firstID {
		t.Errorf("drew %+v, want the note that was put back", drawn)
	}
	first.mustSettle(firstID, "done")
	memory := second.wantOnlyNoteIs("done")
	if memory.Comment != "Wunderbar" || !slices.Equal(memory.Photos, []string{firstPhoto}) || memory.SettledAt == nil {
		t.Errorf("got %+v, want the comment, the photo and a date", memory)
	}
}

func TestPuttingBackAMemoryIsRefusedWhileACopyIsInTheJar(t *testing.T) {
	_, first, second := memoryOfTwo(t)
	second.mustAdd(secondID, "papiermond")
	status, body := first.settle(firstID, "jar")
	wantDuplicateOf(t, "Robin", status, body)
	second.mustSettle(secondID, "binned")
	first.mustSettle(firstID, "jar")
}

func TestABinnedNoteIsRecoverableFor30Days(t *testing.T) {
	w, first, second := couple(t)
	first.mustAdd(firstID, "Papiermond")
	w.wait(2 * binLimit)
	first.mustSettle(firstID, "binned")
	w.wait(binLimit - tolerance)
	if binned := second.wantOnlyNoteIs("binned"); binned.SettledAt == nil {
		t.Errorf("got no date in %+v", binned)
	}
	second.mustSettle(firstID, "jar")
	if recovered := first.wantOnlyNoteIs("jar"); recovered.SettledAt != nil || recovered.Author != "Alex" {
		t.Errorf("got %+v, want it back as it was", recovered)
	}
	first.mustSettle(firstID, "binned")
	w.wait(binLimit)
	if status, body := first.settleFrom(firstID, "binned", "jar"); status != http.StatusNotFound {
		t.Errorf("after 30 days: got %d %q, want 404", status, body)
	}
}

func TestOnlyExpiredBinnedNotesAreDeleted(t *testing.T) {
	w, first, _ := couple(t)
	first.mustAdd(firstID, "Papiermond")
	first.mustAdd(secondID, "Nachtzug")
	first.mustAdd(thirdID, "Die Inselärztin")
	first.mustSettle(firstID, "binned")
	first.mustSettle(secondID, "done")
	w.wait(binLimit)
	notes := first.notes()
	if len(notes) != 2 {
		t.Fatalf("got %+v, want the memory and the note in the jar", notes)
	}
	for _, kept := range notes {
		if kept.ID == firstID {
			t.Errorf("got %+v, want it deleted", kept)
		}
	}
}

func TestRecoveringADuplicateIsRefused(t *testing.T) {
	_, first, second := couple(t)
	first.mustAdd(firstID, "Papiermond")
	first.mustSettle(firstID, "binned")
	second.mustAdd(secondID, "papiermond")
	status, body := first.settle(firstID, "jar")
	wantDuplicateOf(t, "Robin", status, body)
	second.mustSettle(secondID, "done")
	first.mustSettle(firstID, "jar")
}
