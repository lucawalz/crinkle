package web_test

import (
	"net/http"
	"reflect"
	"testing"
	"testing/fstest"
	"time"

	"github.com/lucawalz/crinkle/internal/web"
)

const drawStreaming = drawMovies + "?streaming=true"

func provider(id int, name string) object {
	return object{"provider_id": id, "provider_name": name, "display_priority": 1}
}

func (m *tmdb) stream(path string, subscriptions ...object) {
	m.set(func(m *tmdb) {
		m.titles[path]["de-DE"]["watch/providers"] = object{"results": object{
			"DE": object{"flatrate": subscriptions, "rent": []object{provider(9, "Amazon Prime Video")}, "buy": []object{provider(2, "Apple TV Store")}},
			"US": object{"flatrate": []object{provider(9, "Amazon Prime Video")}},
		}}
	})
}

func (p *phone) wantStreaming(id string, want streaming) {
	p.t.Helper()
	got := p.noteWith(id).Match
	if got == nil || got.About == nil || got.About.Streaming == nil || !reflect.DeepEqual(*got.About.Streaming, want) {
		p.t.Errorf("got %+v, want it streaming on %+v", got, want)
	}
}

func (p *phone) wantStreamingDraw(id string) {
	p.t.Helper()
	response, body := p.send(http.MethodPost, drawStreaming)
	if response.StatusCode != http.StatusOK {
		p.t.Fatalf("got %d %q, want 200", response.StatusCode, body)
	}
	if got := p.noteWith(id).State; got != "open" {
		p.t.Errorf("got %q, want the streaming note open", got)
	}
}

func (p *phone) wantNothingStreams() {
	p.t.Helper()
	p.wantRefusal(drawStreaming, "nothing streams")
}

func TestAMatchedNoteShowsItsGermanSubscriptions(t *testing.T) {
	w, first, _ := couple(t)
	w.tmdb.stock()
	w.tmdb.stream("/movie/11", provider(2750, "RTL+"), provider(2100, "Amazon Prime Video with Ads"), provider(9, "Amazon Prime Video"), provider(1796, "Netflix Standard with Ads"))
	first.mustAddMatched(firstID, "papierm", moonMatch)
	first.mustAddMatched(secondID, "nachtzug", trainMatch)
	first.wantStreaming(firstID, streaming{Services: []string{"Netflix", "Prime Video"}, Others: []string{"RTL+"}})
	first.wantStreaming(secondID, streaming{Services: []string{}, Others: []string{}})
}

func TestStreamingIsRefreshedDailyForHeldNotes(t *testing.T) {
	w, first, _ := couple(t)
	w.tmdb.stock()
	first.mustAddMatched(firstID, "papierm", moonMatch)
	first.mustAddMatched(secondID, "nachtzug", trainMatch)
	first.mustSettle(secondID, "done")
	checked := first.noteWith(firstID).Match.CheckedAt
	w.tmdb.stream("/movie/11", provider(8, "Netflix"))
	w.tmdb.stream("/tv/12", provider(8, "Netflix"))
	netflix, nothing := streaming{Services: []string{"Netflix"}, Others: []string{}}, streaming{Services: []string{}, Others: []string{}}

	w.wait(day - time.Hour)
	w.refresh()
	first.wantStreaming(firstID, nothing)

	w.wait(2 * time.Hour)
	w.tmdb.set(func(m *tmdb) { m.down = true })
	w.refresh()
	first.wantStreaming(firstID, nothing)
	if got := first.noteWith(firstID).Match.CheckedAt; !got.Equal(checked) {
		t.Errorf("a failed refresh changed the age from %v to %v", checked, got)
	}

	w.tmdb.set(func(m *tmdb) { m.down = false })
	w.refresh()
	first.wantStreaming(firstID, netflix)
	first.wantStreaming(secondID, nothing)
	if got := first.noteWith(firstID).Match.CheckedAt; got.Sub(checked) < day {
		t.Errorf("got the age %v, want it renewed", got)
	}

	first.mustAddMatched(thirdID, "nachtzug", trainMatch)
	first.wantStreaming(thirdID, netflix)
}

func TestADrawCanBeLimitedToWhatStreamsOnTheServices(t *testing.T) {
	w, first, second := couple(t)
	w.tmdb.stock()
	w.tmdb.stream("/movie/11", provider(1796, "Netflix Standard with Ads"))
	w.tmdb.stream("/tv/12", provider(2750, "RTL+"))
	first.wantRefusal(drawStreaming, "empty jar")
	first.mustAddMatched(secondID, "nachtzug", trainMatch)
	first.mustAdd(thirdID, "Die Inselärztin")
	first.wantNothingStreams()

	first.mustAddMatched(firstID, "papierm", moonMatch)
	w.random = func(n int) int {
		if n != 1 {
			t.Errorf("drew among %d notes, want 1", n)
		}
		return 0
	}
	first.wantStreamingDraw(firstID)
	first.mustSettle(firstID, "jar")
	second.wantStreamingDraw(firstID)
	second.mustSettle(firstID, "jar")

	w.random = func(n int) int { return n - 1 }
	drawn := second.draw()
	first.wantStreamingDraw(drawn.ID)
}

func TestStartRefusesUnreadableStreamingServices(t *testing.T) {
	for _, services := range []string{"Netflix", "Netflix=", "=8", "Netflix=eight", "Netflix=0", "Netflix=8;Prime Video"} {
		_, err := web.New(t.Context(), newDatabase(t), web.Config{
			PublicURL: "https://crinkle.example", ClientID: clientID, ClientSecret: clientSecret,
			IdleLimit: day, TotalLimit: day, Now: time.Now, Site: fstest.MapFS{}, StreamingServices: services,
		})
		if err == nil {
			t.Errorf("%q was accepted", services)
		}
	}
}
