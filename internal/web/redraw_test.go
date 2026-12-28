package web_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"
)

func signInOnEvening(t *testing.T, w *world, local string, phones map[*phone]account) {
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

func (p *phone) wantRefusal(path, reason string) {
	p.t.Helper()
	response, body := p.send(http.MethodPost, path)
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

func TestDrawingIsNeverLimited(t *testing.T) {
	w, first, second := fullJar(t)
	signInOnEvening(t, w, "2027-02-10 20:00", map[*phone]account{first: alex, second: robin})
	for range 10 {
		back := first.putBackDrawn()
		if next := second.putBackDrawn(); next.ID == back.ID {
			t.Errorf("%q came up again right away", next.Title)
		}
	}
}

func TestTheOnlyNoteCanBeDrawnAgainRightAway(t *testing.T) {
	_, first, _ := couple(t)
	first.mustAdd(firstID, "Papiermond")
	first.putBackDrawn()
	first.putBackDrawn()
}

func TestTheNoteJustPutBackIsLeftOutUntilFourInTheMorning(t *testing.T) {
	for _, night := range []struct{ evening, last, next string }{
		{"2027-02-10 20:00", "2027-02-11 03:59", "2027-02-11 04:00"},
		{"2027-03-27 21:00", "2027-03-28 03:59", "2027-03-28 04:00"},
		{"2027-10-30 21:00", "2027-10-31 03:59", "2027-10-31 04:00"},
	} {
		w, first, _ := fullJar(t)
		signInOnEvening(t, w, night.evening, map[*phone]account{first: alex})
		first.putBackDrawn()
		var among int
		w.random = func(n int) int { among = n; return 0 }
		for moment, want := range map[string]int{night.last: 2, night.next: 3} {
			signInOnEvening(t, w, moment, nil)
			drawn := first.draw()
			if among != want {
				t.Errorf("%s: picked among %d notes, want %d", moment, among, want)
			}
			if _, err := w.pool.Exec(t.Context(), `UPDATE notes SET state = 'jar', unfolded_by = NULL WHERE id = $1`, drawn.ID); err != nil {
				t.Fatal(err)
			}
		}
	}
}

func TestBothPeopleSeeTheSameOpenNote(t *testing.T) {
	_, first, second := fullJar(t)
	drawn := first.draw()
	for _, phone := range []*phone{first, second} {
		if seen := phone.draw(); seen.ID != drawn.ID {
			t.Errorf("got %+v, want %+v", seen, drawn)
		}
	}
}

func TestChoosingOnPurposeIsNeverLimited(t *testing.T) {
	w, first, second := fullJar(t)
	signInOnEvening(t, w, "2027-02-10 20:00", map[*phone]account{first: alex, second: robin})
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

func (p *phone) unfold(id string) note {
	p.t.Helper()
	response, body := p.send(http.MethodPost, "/api/notes/"+id+"/unfold")
	var seen note
	if err := json.Unmarshal([]byte(body), &seen); err != nil || response.StatusCode != http.StatusOK || seen.ID != id || seen.Folded {
		p.t.Fatalf("got %d %q, want the unfolded note", response.StatusCode, body)
	}
	return seen
}

func TestADrawnNoteStaysFoldedUntilEachPersonUnfoldsIt(t *testing.T) {
	_, first, second := fullJar(t)
	drawn := first.draw()
	second.draw()
	if !drawn.Folded || !first.noteWith(drawn.ID).Folded || !second.noteWith(drawn.ID).Folded {
		t.Error("the note is unfolded although nobody unfolded it")
	}
	first.unfold(drawn.ID)
	first.unfold(drawn.ID)
	if first.noteWith(drawn.ID).Folded || !second.noteWith(drawn.ID).Folded {
		t.Error("want the note unfolded for one person only")
	}
	second.unfold(drawn.ID)
	if second.noteWith(drawn.ID).Folded {
		t.Error("the note is folded again")
	}
}

func TestChoosingTheNoteTheOtherPersonJustDrewUnfoldsIt(t *testing.T) {
	_, first, second := couple(t)
	first.mustAdd(firstID, "Papiermond")
	first.draw()
	if status, body := second.settleFrom(firstID, "jar", "open"); status != http.StatusOK {
		t.Errorf("got %d %q, want 200", status, body)
	}
	if second.noteWith(firstID).Folded || !first.noteWith(firstID).Folded {
		t.Error("want the note unfolded for the person who chose it")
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
