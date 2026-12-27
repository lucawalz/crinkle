package web_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"
)

func evening(t *testing.T, w *world, local string, phones map[*phone]account) {
	t.Helper()
	berlin, err := time.LoadLocation("Europe/Berlin")
	if err != nil {
		t.Fatal(err)
	}
	moment, err := time.ParseInLocation("2006-01-02 15:04", local, berlin)
	if err != nil {
		t.Fatal(err)
	}
	w.offset.Store(int64(time.Until(moment)))
	for phone, person := range phones {
		phone.signIn(person)
	}
}

func (p *phone) putBackDrawn() note {
	p.t.Helper()
	drawn := p.draw()
	p.mustSettle(drawn.ID, "jar")
	return drawn
}

func (p *phone) wantNoDraw(reason string) {
	p.t.Helper()
	response, body := p.send(http.MethodPost, drawMovies)
	var refusal struct{ Error string }
	if err := json.Unmarshal([]byte(body), &refusal); err != nil || response.StatusCode != http.StatusConflict || refusal.Error != reason {
		p.t.Errorf("got %d %q, want 409 %q", response.StatusCode, body, reason)
	}
}

func (p *phone) noteWith(id string) note {
	p.t.Helper()
	for _, note := range p.notes() {
		if note.ID == id {
			return note
		}
	}
	p.t.Fatalf("note %s is missing", id)
	return note{}
}

func fullJar(t *testing.T) (*world, *phone, *phone) {
	t.Helper()
	w, first, second := couple(t)
	first.mustAdd(firstID, "Papiermond")
	first.mustAdd(secondID, "Nachtzug")
	first.mustAdd(thirdID, "Die Inselärztin")
	return w, first, second
}

func TestEachPersonRedrawsOncePerEvening(t *testing.T) {
	w, first, second := fullJar(t)
	evening(t, w, "2027-02-10 20:00", map[*phone]account{first: alex, second: robin})
	first.putBackDrawn()
	first.putBackDrawn()
	first.wantNoDraw("no redraw left")
	second.putBackDrawn()
	second.wantNoDraw("no redraw left")

	evening(t, w, "2027-02-11 03:59", nil)
	first.wantNoDraw("no redraw left")
	evening(t, w, "2027-02-11 04:00", nil)
	first.putBackDrawn()
	first.putBackDrawn()
	first.wantNoDraw("no redraw left")
}

func TestTheEveningEndsAtFourAcrossClockChanges(t *testing.T) {
	for _, day := range []struct{ before, last, next string }{
		{"2027-03-27 21:00", "2027-03-28 03:59", "2027-03-28 04:00"},
		{"2027-10-30 21:00", "2027-10-31 03:59", "2027-10-31 04:00"},
	} {
		w, first, _ := fullJar(t)
		evening(t, w, day.before, map[*phone]account{first: alex})
		first.putBackDrawn()
		first.putBackDrawn()
		evening(t, w, day.last, nil)
		first.wantNoDraw("no redraw left")
		evening(t, w, day.next, nil)
		first.draw()
	}
}

func TestDrawingAfterDoingOrBinningIsNoRedraw(t *testing.T) {
	w, first, _ := fullJar(t)
	evening(t, w, "2027-02-10 20:00", map[*phone]account{first: alex})
	first.mustSettle(first.draw().ID, "done")
	first.mustSettle(first.draw().ID, "binned")
	first.putBackDrawn()
	first.wantNoDraw("empty jar")
}

func TestARedrawLeavesOutTheNoteJustPutBack(t *testing.T) {
	w, first, second := couple(t)
	first.mustAdd(firstID, "Papiermond")
	first.mustAdd(secondID, "Nachtzug")
	evening(t, w, "2027-02-10 20:00", map[*phone]account{first: alex, second: robin})
	back := first.putBackDrawn()
	if !second.noteWith(back.ID).Resting {
		t.Error("the note just put back is not marked")
	}
	w.random = func(n int) int {
		if n != 1 {
			t.Errorf("picked among %d notes, want 1", n)
		}
		return 0
	}
	other := first.draw()
	if other.ID == back.ID {
		t.Error("the redraw gave the note just put back")
	}
	first.mustSettle(other.ID, "jar")
	if first.noteWith(back.ID).Resting || !first.noteWith(other.ID).Resting {
		t.Error("want only the last note put back to be marked")
	}
	if again := second.draw(); again.ID != back.ID {
		t.Errorf("got %+v, want the other note", again)
	}
}

func TestTheOnlyNoteCannotBeRedrawnUntilTheNextEvening(t *testing.T) {
	w, first, _ := couple(t)
	first.mustAdd(firstID, "Papiermond")
	evening(t, w, "2027-02-10 20:00", map[*phone]account{first: alex})
	first.putBackDrawn()
	first.wantNoDraw("empty jar")
	evening(t, w, "2027-02-11 20:00", nil)
	if first.noteWith(firstID).Resting {
		t.Error("the note is still marked on the next evening")
	}
	first.draw()
}

func TestSeeingTheOpenNoteAgainCostsNoRedraw(t *testing.T) {
	w, first, second := fullJar(t)
	evening(t, w, "2027-02-10 20:00", map[*phone]account{first: alex, second: robin})
	first.putBackDrawn()
	drawn := first.draw()
	if again := first.draw(); again.ID != drawn.ID {
		t.Errorf("got %+v, want %+v", again, drawn)
	}
	if seen := second.draw(); seen.ID != drawn.ID {
		t.Errorf("got %+v, want %+v", seen, drawn)
	}
	first.mustSettle(drawn.ID, "jar")
	second.draw()
}

func TestChoosingOnPurposeIsNeverLimited(t *testing.T) {
	w, first, second := fullJar(t)
	evening(t, w, "2027-02-10 20:00", map[*phone]account{first: alex, second: robin})
	first.putBackDrawn()
	first.putBackDrawn()
	first.wantNoDraw("no redraw left")
	for range 3 {
		first.mustSettle(firstID, "open")
		if seen := second.noteWith(firstID); seen.State != "open" || seen.Folded {
			t.Errorf("got %+v, want the chosen note shown directly", seen)
		}
		if status, body := second.settle(secondID, "open"); status != http.StatusConflict || body != "{\"error\":\"another note is open\"}\n" {
			t.Errorf("choosing a second note: got %d %q, want 409", status, body)
		}
		first.mustSettle(firstID, "jar")
	}
	first.mustSettle(firstID, "done")
	if status, _ := first.settleFrom(firstID, "done", "open"); status != http.StatusConflict {
		t.Errorf("choosing a memory: got %d, want 409", status)
	}
}

func TestTheOtherPersonUnfoldsADrawnNoteThemselves(t *testing.T) {
	_, first, second := fullJar(t)
	drawn := first.draw()
	if drawn.Folded || first.noteWith(drawn.ID).Folded {
		t.Error("the note is crumpled for the person who drew it")
	}
	if !second.noteWith(drawn.ID).Folded {
		t.Error("the note is not crumpled for the other person")
	}
	unfold := "/api/notes/" + drawn.ID + "/unfold"
	for range 2 {
		response, body := second.send(http.MethodPost, unfold)
		var seen note
		if err := json.Unmarshal([]byte(body), &seen); err != nil || response.StatusCode != http.StatusOK || seen.ID != drawn.ID || seen.Folded {
			t.Errorf("got %d %q, want the unfolded note", response.StatusCode, body)
		}
	}
	if second.noteWith(drawn.ID).Folded {
		t.Error("the note is crumpled again")
	}
}

func TestSettlingDoesNotWaitForTheOtherPerson(t *testing.T) {
	_, first, second := fullJar(t)
	drawn := first.draw()
	first.mustSettle(drawn.ID, "done")
	if second.noteWith(drawn.ID).Folded {
		t.Error("a memory is crumpled")
	}
	if response, _ := second.send(http.MethodPost, "/api/notes/"+drawn.ID+"/unfold"); response.StatusCode != http.StatusConflict {
		t.Errorf("unfolding a settled note: got %d, want 409", response.StatusCode)
	}
	if response, _ := second.send(http.MethodPost, "/api/notes/"+unknownID+"/unfold"); response.StatusCode != http.StatusNotFound {
		t.Errorf("unfolding an unknown note: got %d, want 404", response.StatusCode)
	}
}
