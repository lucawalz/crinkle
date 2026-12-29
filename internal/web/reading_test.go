package web_test

import (
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

const (
	modelKey        = "model-key"
	modelName       = "reading-model"
	maxSchemaUnions = 16
	reelPath        = "/reel/AbC-12_x/embed/captioned/"
	videoPath       = "/reels/AbC-12_x"
	speechPath      = "/v1/audio/transcriptions"
	speechModel     = "hearing-model"
)

type outside struct {
	url string

	mu       sync.Mutex
	pages    map[string]string
	status   int
	location string
	answer   any
	stopped  string
	down     bool
	requests []string
}

func startOutside(t *testing.T) *outside {
	t.Helper()
	o := &outside{pages: map[string]string{}, status: http.StatusOK, stopped: "end_turn"}
	server := httptest.NewServer(http.HandlerFunc(o.serve))
	t.Cleanup(server.Close)
	o.url = server.URL
	return o
}

func (o *outside) set(change func(*outside)) {
	o.mu.Lock()
	defer o.mu.Unlock()
	change(o)
}

func (o *outside) asked() []string {
	o.mu.Lock()
	defer o.mu.Unlock()
	return slices.Clone(o.requests)
}

func (o *outside) serve(w http.ResponseWriter, r *http.Request) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if r.URL.Path == speechPath && (r.Header.Get("Authorization") != "Bearer "+modelKey || r.FormValue("model") != speechModel) {
		http.Error(w, "refused", http.StatusUnauthorized)
		return
	}
	if r.URL.Path != "/v1/messages" {
		o.requests = append(o.requests, r.Method+" "+r.URL.RequestURI())
		w.Header().Set("Location", o.location)
		w.WriteHeader(o.status)
		_, _ = fmt.Fprint(w, o.pages[r.URL.Path])
		return
	}
	var question struct {
		Model    string
		Tools    []any
		Messages []struct{ Content []map[string]any }
		Output   struct {
			Format struct {
				Type   string
				Schema any
			}
		} `json:"output_config"`
	}
	_ = json.NewDecoder(r.Body).Decode(&question)
	if r.Header.Get("X-Api-Key") != modelKey || question.Model != modelName || question.Output.Format.Type != "json_schema" || question.Tools != nil || len(question.Messages) != 1 || unions(question.Output.Format.Schema) > maxSchemaUnions {
		http.Error(w, `{"type":"error"}`, http.StatusBadRequest)
		return
	}
	asked := ""
	for _, part := range question.Messages[0].Content {
		asked += fmt.Sprint(part["type"], " ", part["text"], "\n")
	}
	o.requests = append(o.requests, asked)
	if o.down {
		http.Error(w, `{"type":"error"}`, http.StatusTooManyRequests)
		return
	}
	text, raw := o.answer.(string)
	if !raw {
		encoded, _ := json.Marshal(o.answer)
		text = string(encoded)
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(object{"type": "message", "role": "assistant", "stop_reason": o.stopped, "content": []object{{"type": "text", "text": text}}})
}

func unions(schema any) int {
	count := 0
	switch part := schema.(type) {
	case map[string]any:
		if _, list := part["type"].([]any); list || part["anyOf"] != nil {
			count++
		}
		for _, each := range part {
			count += unions(each)
		}
	case []any:
		for _, each := range part {
			count += unions(each)
		}
	}
	return count
}

func reelPage(caption string) string {
	return `<html><body><div class="Header">login</div><div class="Caption"><a class="CaptionUsername" href="#">lantern_town</a><br/><br/>` + caption + `<div class="CaptionComments">View all comments</div></div></body></html>`
}

func answerWith(found ...object) object {
	ideas := []object{}
	for _, each := range found {
		if each["en"] == nil {
			each["de"], each["en"] = maps.Clone(each), maps.Clone(each)
		}
		ideas = append(ideas, each)
	}
	return object{"name_missing": false, "ideas": ideas}
}

func festival() object {
	return object{"jar": "activities", "title": "Lampionfest", "highlights": []string{"Laternenlauf", "Livemusik"}, "price": "5 €", "dates": "1. bis 3. August", "missing": []string{"Uhrzeit"}}
}

func sharing(t *testing.T) (*world, *phone, string) {
	t.Helper()
	w, first, _ := couple(t)
	return w, first, first.shareKey()
}

func (w *world) read() {
	w.t.Helper()
	if err := w.app.ReadShares(w.t.Context()); err != nil {
		w.t.Fatal(err)
	}
}

func (w *world) shareIn(key, language, text string) {
	w.t.Helper()
	if status, body := w.share(key, language, sent{"text", text}); status != http.StatusCreated {
		w.t.Fatalf("got %d %q, want 201", status, body)
	}
}

func (p *phone) wantNoNotes(waiting int) {
	p.t.Helper()
	if notes := p.notes(); len(notes) != 0 {
		p.t.Errorf("got the notes %+v, want none", notes)
	}
	if got := p.world.count("shares WHERE settled_at IS NULL"); got != waiting {
		p.t.Errorf("%d shares wait, want %d", got, waiting)
	}
}

func TestASharedReelBecomesANoteToCheck(t *testing.T) {
	w, phone, key := sharing(t)
	w.outside.set(func(o *outside) {
		o.pages[reelPath] = reelPage("Lampionfest &amp; Musik<br/>am <a href=\"https://evil.example\">#hafen</a>")
		o.answer = answerWith(festival())
	})
	w.shareIn(key, "de-DE", reel+"/?igsh=abc")
	w.read()
	got := phone.wantOnlyNote("Lampionfest")
	want := "Wann: 1. bis 3. August\nPreis: 5 €\n\n– Laternenlauf\n– Livemusik"
	if got.Text != want || got.Jar != "activities" || got.Author != "Alex" || !got.Unchecked || !strings.HasPrefix(got.Link, reel) || got.Original != "Lampionfest & Musik\nam #hafen" {
		t.Errorf("got %+v", got)
	}
	asked := w.outside.asked()
	if len(asked) != 2 || asked[0] != "GET "+reelPath || !strings.Contains(asked[1], "Account: lantern_town\nText:\nLampionfest & Musik\nam #hafen") {
		t.Errorf("asked %q", asked)
	}
	for _, name := range []string{"Alex", "Robin", "example.com"} {
		if strings.Contains(asked[1], name) {
			t.Errorf("the model was told %q", name)
		}
	}
	w.wantAnswer(key, reel, http.StatusOK, alexHadIt)

	if status, body := phone.sendJSON(http.MethodPatch, "/api/notes/"+got.ID, fields{}); status != http.StatusOK {
		t.Fatalf("got %d %q", status, body)
	}
	if checked := phone.wantOnlyNote("Lampionfest"); checked.Unchecked || checked.Text != want {
		t.Errorf("got %+v", checked)
	}
}

func TestAReelIsReadFromItsCaptionItsPicturesAndItsSpeech(t *testing.T) {
	video := object{"frames": [][]byte{[]byte("one"), []byte("two")}, "sound": []byte("music")}
	for name, given := range map[string]struct {
		caption, speech string
		video           any
		want            []string
		notes           int
	}{
		"all three":           {"Lampionfest", `{"text":" Kommt zum Hafen. "}`, video, []string{"Text:\nLampionfest\n\nSpoken in the video:\nKommt zum Hafen.\n", "text Still frames from the video follow.\nimage ", "image <nil>\nimage "}, 1},
		"no caption":          {"", `{"text":""}`, video, []string{"Text:\n\ntext Still frames"}, 1},
		"no speech":           {"Lampionfest", "broken", video, []string{"Text:\nLampionfest\ntext Still frames"}, 1},
		"no video":            {"Lampionfest", "", "broken", []string{"Text:\nLampionfest\n"}, 1},
		"nothing to be found": {"", "", "broken", nil, 0},
	} {
		t.Run(name, func(t *testing.T) {
			w, phone, key := sharing(t)
			w.reelsURL = w.outside.url
			w.start(alex.email, robin.email)
			w.outside.set(func(o *outside) {
				opened, _ := json.Marshal(given.video)
				o.pages[reelPath], o.pages[videoPath], o.pages[speechPath] = reelPage(given.caption), string(opened), given.speech
				o.answer = answerWith(festival())
			})
			w.shareIn(key, "en", reel)
			w.read()
			if notes := phone.notes(); len(notes) != given.notes {
				t.Fatalf("got %d notes, want %d", len(notes), given.notes)
			}
			asked := w.outside.asked()
			for _, part := range given.want {
				if told := asked[len(asked)-1]; !strings.Contains(told, part) {
					t.Errorf("the model was told %q without %q", told, part)
				}
			}
		})
	}
}

func TestAnythingUncertainWaits(t *testing.T) {
	unsure, unnamed, unknownJar := festival(), answerWith(festival()), festival()
	unsure["jar"], unnamed["name_missing"], unknownJar["jar"] = "unsure", true, "people"
	for name, answer := range map[string]any{
		"no idea": answerWith(), "several ideas": answerWith(festival(), festival()), "an unsure jar": answerWith(unsure),
		"no name": unnamed, "an unknown jar": answerWith(unknownJar),
	} {
		t.Run(name, func(t *testing.T) {
			w, phone, key := sharing(t)
			w.outside.set(func(o *outside) { o.answer = answer })
			w.shareIn(key, "en", "Etwas über Lampions")
			w.read()
			phone.wantNoNotes(1)
			w.wait(2 * day)
			w.read()
			if asked := w.outside.asked(); len(asked) != 1 {
				t.Errorf("asked %d times", len(asked))
			}
		})
	}
}

func TestAReelWithoutACaptionWaitsWithoutAskingTheModel(t *testing.T) {
	for name, prepare := range map[string]func(*outside){
		"a login page":    func(o *outside) { o.pages[reelPath] = "<div>Log in</div>" },
		"a redirect":      func(o *outside) { o.status, o.location = http.StatusFound, "/accounts/login/" },
		"a removed reel":  func(o *outside) { o.status = http.StatusNotFound },
		"an empty record": func(o *outside) { o.pages[reelPath] = reelPage("") },
	} {
		t.Run(name, func(t *testing.T) {
			w, phone, key := sharing(t)
			w.outside.set(prepare)
			w.shareIn(key, "en", reel)
			w.read()
			phone.wantNoNotes(1)
			w.wait(2 * day)
			w.read()
			if asked := w.outside.asked(); !slices.Equal(asked, []string{"GET " + reelPath}) {
				t.Errorf("asked %q", asked)
			}
		})
	}
}

func TestAFailedReadingIsTriedThreeTimesAndSurvivesARestart(t *testing.T) {
	for name, broken := range map[string]func(*outside){
		"the model is down":  func(o *outside) { o.down = true },
		"no json":            func(o *outside) { o.answer = "Sure! Here is" },
		"an answer cut off":  func(o *outside) { o.stopped = "max_tokens" },
		"a title too long":   func(o *outside) { o.answer = answerWith(object{"jar": "movies", "title": strings.Repeat("a", 201)}) },
		"a title of nothing": func(o *outside) { o.answer = answerWith(object{"jar": "movies", "title": " "}) },
	} {
		t.Run(name, func(t *testing.T) {
			w, phone, key := sharing(t)
			w.outside.set(func(o *outside) { o.answer = answerWith(festival()) })
			w.outside.set(broken)
			w.shareIn(key, "en", "Lampionfest")
			w.read()
			w.read()
			phone.mustAdd(firstID, "Papiermond")
			w.start(alex.email, robin.email)
			for range 5 {
				w.wait(12 * time.Hour)
				w.read()
			}
			if asked := w.outside.asked(); len(asked) != 3 {
				t.Errorf("asked %d times, want 3", len(asked))
			}
			if notes := phone.world.count("notes"); notes != 1 {
				t.Errorf("got %d notes, want 1", notes)
			}
		})
	}
	w, _, key := sharing(t)
	w.outside.set(func(o *outside) { o.down, o.answer = true, answerWith(festival()) })
	w.shareIn(key, "en", "Lampionfest")
	w.read()
	w.outside.set(func(o *outside) { o.down = false })
	w.wait(time.Hour)
	w.read()
	if w.count("notes") != 1 {
		t.Error("the second attempt added no note")
	}
}

func TestWithoutAModelOrCaptionsNothingLeavesCrinkle(t *testing.T) {
	w, phone, key := sharing(t)
	w.modelOff = true
	w.start(alex.email, robin.email)
	w.shareIn(key, "en", reel)
	w.read()
	phone.wantNoNotes(1)
	w.modelOff, w.captionsOff = false, true
	w.start(alex.email, robin.email)
	w.read()
	phone.wantNoNotes(1)
	if asked := w.outside.asked(); len(asked) != 0 {
		t.Errorf("asked %q", asked)
	}
}

func TestScreenshotsAreReadAndThenDeleted(t *testing.T) {
	w, phone, key := sharing(t)
	w.outside.set(func(o *outside) { o.answer = answerWith(festival()) })
	if status, body := w.share(key, "en", sent{"screenshot", jpegOf(t, photoWidth, photoHeight)}); status != http.StatusCreated {
		t.Fatalf("got %d %q", status, body)
	}
	w.read()
	phone.wantOnlyNote("Lampionfest")
	if asked := w.outside.asked(); len(asked) != 1 || !strings.Contains(asked[0], "image ") {
		t.Errorf("asked %q", asked)
	}
	if left := w.count("screenshots"); left != 0 {
		t.Errorf("%d screenshots are left", left)
	}
}

func TestANoteIsFilledInInBothLanguagesUntilItIsEdited(t *testing.T) {
	w, phone, key := sharing(t)
	w.outside.set(func(o *outside) {
		o.answer = answerWith(object{"jar": "travel", "de": object{"title": "Drei Tage am Mondsee", "price": "40 € pro Nacht"}, "en": object{"title": "Three days at Mondsee", "price": "€40 a night"}})
	})
	w.shareIn(key, "en-GB", "Three days at Mondsee")
	w.read()
	got := phone.wantOnlyNote("Three days at Mondsee")
	if german := got.Versions["de"]; got.Text != "Price: €40 a night" || german.Title != "Drei Tage am Mondsee" || german.Text != "Preis: 40 € pro Nacht" {
		t.Errorf("got %+v", got)
	}
	for _, change := range []fields{{"link": "https://example.com"}, {"text": "Im Mai"}} {
		if status, body := phone.sendJSON(http.MethodPatch, "/api/notes/"+got.ID, change); status != http.StatusOK {
			t.Fatalf("got %d %q", status, body)
		}
		if after := phone.wantOnlyNote("Three days at Mondsee"); (after.Versions == nil) != (change["text"] != nil) {
			t.Errorf("after %v got the versions %+v", change, after.Versions)
		}
	}
}

func TestAnIdeaThatIsAlreadyANoteWaits(t *testing.T) {
	w, phone, key := sharing(t)
	if status, _ := phone.sendJSON(http.MethodPost, "/api/notes", fields{"id": firstID, "jar": "activities", "title": "lampionfest"}); status != http.StatusCreated {
		t.Fatal(status)
	}
	w.outside.set(func(o *outside) { o.answer = answerWith(festival()) })
	w.shareIn(key, "en", "Lampionfest im Hafen")
	w.read()
	phone.wantOnlyNote("lampionfest")
	if w.count("shares WHERE settled_at IS NULL") != 1 {
		t.Error("the share does not wait")
	}
}

func TestARecipeBecomesPlainLines(t *testing.T) {
	w, phone, key := sharing(t)
	w.outside.set(func(o *outside) {
		o.answer = answerWith(object{"jar": "cooking", "title": "Mondkuchen", "recipe": object{"servings": "2", "ingredients": []string{"200 g Mehl", "1 EL Öl"}, "steps": []string{"Mischen", "Backen"}}})
	})
	w.shareIn(key, "de", "Mondkuchen")
	w.read()
	if got := phone.wantOnlyNote("Mondkuchen"); got.Text != "Portionen: 2\n\nZutaten\n– 200 g Mehl\n– 1 EL Öl\n\nZubereitung\n1. Mischen\n2. Backen" {
		t.Errorf("got %q", got.Text)
	}
}

func TestOnlyACertainTitleIsMatched(t *testing.T) {
	film := func(id int, title, released string) object {
		return object{"id": id, "media_type": "movie", "title": title, "original_title": title, "release_date": released}
	}
	for name, test := range map[string]struct {
		year  any
		found []object
		want  bool
	}{
		"one result":          {nil, []object{film(1, "Papiermond", "1999-01-01"), film(2, "Papiermond II", "2001-01-01")}, true},
		"two of the same":     {nil, []object{film(1, "Papiermond", "1999-01-01"), film(2, "Papiermond", "2020-01-01")}, false},
		"the year decides":    {2020, []object{film(1, "Papiermond", "1999-01-01"), film(2, "Papiermond", "2020-01-01")}, true},
		"the year is another": {2021, []object{film(1, "Papiermond", "1999-01-01")}, false},
		"nothing":             {nil, nil, false},
	} {
		t.Run(name, func(t *testing.T) {
			w, phone, key := sharing(t)
			w.tmdb.set(func(m *tmdb) { m.found["Papiermond"] = test.found })
			w.outside.set(func(o *outside) {
				o.answer = answerWith(object{"jar": "movies", "title": "Papiermond", "year": test.year})
			})
			w.shareIn(key, "de", "Papiermond")
			w.read()
			if got := phone.wantOnlyNote("Papiermond"); (got.Match != nil) != test.want {
				t.Errorf("got the match %+v", got.Match)
			}
		})
	}
}

func TestOnlyACertainPlaceIsPinned(t *testing.T) {
	for name, test := range map[string]struct {
		main, area string
		down, want bool
	}{
		"name and town fit":  {"Café Lampion", "Hafenweg 1, Zürich, Schweiz", false, true},
		"another town":       {"Café Lampion", "Hafenweg 1, Bern, Schweiz", false, false},
		"another name":       {"Lampion", "Hafenweg 1, Zürich, Schweiz", false, false},
		"the search is down": {"Café Lampion", "Zürich", true, false},
	} {
		t.Run(name, func(t *testing.T) {
			w, phone, key := sharing(t)
			w.places.set(func(p *places) {
				p.down = test.down
				p.found = []object{{"placePrediction": object{"placeId": lakeID, "structuredFormat": object{"mainText": object{"text": test.main}, "secondaryText": object{"text": test.area}}}}}
				p.at[lakeID] = object{"id": lakeID, "location": object{"latitude": 47.3, "longitude": 8.5}}
			})
			w.outside.set(func(o *outside) {
				o.answer = answerWith(object{"jar": "food", "title": "Cafe Lampion", "place": object{"name": "Cafe Lampion", "town": "Zurich-Kreis 4"}})
			})
			w.shareIn(key, "en", "Cafe Lampion")
			w.read()
			got := phone.wantOnlyNote("Cafe Lampion")
			if (got.Place != nil) != test.want || strings.Contains(got.Text, "Place: Cafe Lampion, Zurich-Kreis 4") == test.want {
				t.Errorf("got the place %+v and the text %q", got.Place, got.Text)
			}
		})
	}
}

func TestTheOriginalTextGoesWithItsLastNote(t *testing.T) {
	w, phone, key := sharing(t)
	w.outside.set(func(o *outside) { o.answer = answerWith(festival()) })
	w.shareIn(key, "en", "Lampionfest")
	w.read()
	phone.mustSettle(phone.wantOnlyNote("Lampionfest").ID, "binned")
	w.wait(31 * day)
	phone.wantNoNotes(0)
	if left := w.count("shares"); left != 0 {
		t.Errorf("%d shares are left", left)
	}
}
