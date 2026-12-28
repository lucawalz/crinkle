package web

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	kindMovie = "movie"
	kindTV    = "tv"

	streamingRegion = "DE"

	german  = "de-DE"
	english = "en-US"

	tmdbTimeout    = 5 * time.Second
	peopleTimeout  = 2 * time.Second
	maxFoundTitles = 8
	yearLength     = 4

	directorJob  = "Director"
	trailerSite  = "YouTube"
	trailerVideo = "Trailer"
)

var (
	tmdbLanguages = map[string]string{inGerman: german, inEnglish: english}

	digraphs = strings.NewReplacer("ae", "ä", "Ae", "Ä", "oe", "ö", "Oe", "Ö", "AE", "Ä", "OE", "Ö")

	ueAsUmlaut = regexp.MustCompile(`(^|[^aeqäAEQÄ])(ue|Ue|UE)`)
)

type titleRef struct {
	Kind string `json:"kind"`
	ID   int64  `json:"id"`
}

type titleSummary struct {
	Title         string   `json:"title"`
	OriginalTitle string   `json:"originalTitle"`
	Year          string   `json:"year"`
	Poster        string   `json:"poster"`
	People        []string `json:"people"`
}

type foundTitle struct {
	titleRef
	titleSummary
}

type titleTexts struct {
	Title    string   `json:"title"`
	Poster   string   `json:"poster"`
	Overview string   `json:"overview"`
	Genres   []string `json:"genres"`
	Trailer  string   `json:"trailer"`
}

type titleStreaming struct {
	Services []string `json:"services"`
	Others   []string `json:"others"`
}

type titleDetails struct {
	titleSummary
	Runtime   int            `json:"runtime"`
	Rating    float64        `json:"rating"`
	German    titleTexts     `json:"de"`
	English   titleTexts     `json:"en"`
	Streaming titleStreaming `json:"streaming"`
}

type tmdbClient struct {
	url      string
	token    string
	services []streamingService
}

type tmdbName struct {
	Name string `json:"name"`
	Job  string `json:"job"`
}

type tmdbTitle struct {
	ID             int64      `json:"id"`
	MediaType      string     `json:"media_type"`
	Title          string     `json:"title"`
	Name           string     `json:"name"`
	OriginalTitle  string     `json:"original_title"`
	OriginalName   string     `json:"original_name"`
	ReleaseDate    string     `json:"release_date"`
	FirstAirDate   string     `json:"first_air_date"`
	Poster         string     `json:"poster_path"`
	Overview       string     `json:"overview"`
	Runtime        int        `json:"runtime"`
	EpisodeRuntime []int      `json:"episode_run_time"`
	Rating         float64    `json:"vote_average"`
	Genres         []tmdbName `json:"genres"`
	Creators       []tmdbName `json:"created_by"`
	LastEpisode    struct {
		Runtime int `json:"runtime"`
	} `json:"last_episode_to_air"`
	Credits struct {
		Crew []tmdbName `json:"crew"`
	} `json:"credits"`
	Videos struct {
		Results []tmdbVideo `json:"results"`
	} `json:"videos"`
	Providers struct {
		Results map[string]struct {
			Subscriptions []tmdbProvider `json:"flatrate"`
		} `json:"results"`
	} `json:"watch/providers"`
}

type tmdbProvider struct {
	ID   int64  `json:"provider_id"`
	Name string `json:"provider_name"`
}

type tmdbVideo struct {
	Key      string `json:"key"`
	Site     string `json:"site"`
	Type     string `json:"type"`
	Official bool   `json:"official"`
}

func (c *tmdbClient) get(ctx context.Context, path string, query url.Values, into any) error {
	return getJSON(ctx, tmdbTimeout, c.url+path+"?"+query.Encode(), c.token, into)
}

func getJSON(ctx context.Context, timeout time.Duration, address, token string, into any) error {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return err
	}
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	return fetchJSON(request, into)
}

func fetchJSON(request *http.Request, into any) error {
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return err
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusOK {
		return statusError{response.StatusCode, fmt.Sprintf("%s answered %s to %s", request.URL.Host, response.Status, request.URL.Path)}
	}
	return json.NewDecoder(response.Body).Decode(into)
}

func (c *tmdbClient) search(ctx context.Context, query, language string) ([]foundTitle, error) {
	regional := tmdbLanguages[language]
	results, err := c.searchSpellings(ctx, query, regional)
	if err != nil {
		return nil, err
	}
	found := make([]foundTitle, len(results))
	ctx, cancel := context.WithTimeout(ctx, peopleTimeout)
	defer cancel()
	var group sync.WaitGroup
	for i, result := range results {
		found[i] = foundTitle{titleRef{result.MediaType, result.ID}, result.summary()}
		group.Go(func() {
			if full, err := c.title(ctx, found[i].titleRef, regional); err == nil {
				found[i].People = full.people()
			}
		})
	}
	group.Wait()
	return found, nil
}

func (c *tmdbClient) searchSpellings(ctx context.Context, query, language string) ([]tmdbTitle, error) {
	umlauts := withUmlauts(query)
	if umlauts == query {
		return c.searchOnce(ctx, query, language)
	}
	var respelled []tmdbTitle
	var respelledErr error
	var group sync.WaitGroup
	group.Go(func() { respelled, respelledErr = c.searchOnce(ctx, umlauts, language) })
	typed, err := c.searchOnce(ctx, query, language)
	group.Wait()
	if err != nil && respelledErr != nil {
		return nil, err
	}
	var exact, others []tmdbTitle
	for _, title := range respelled {
		if strings.EqualFold(title.summary().Title, umlauts) {
			exact = append(exact, title)
		} else {
			others = append(others, title)
		}
	}
	seen := map[titleRef]bool{}
	merged := slices.DeleteFunc(slices.Concat(exact, typed, others), func(title tmdbTitle) bool {
		ref := titleRef{title.MediaType, title.ID}
		known := seen[ref]
		seen[ref] = true
		return known
	})
	return merged[:min(maxFoundTitles, len(merged))], nil
}

func (c *tmdbClient) searchOnce(ctx context.Context, query, language string) ([]tmdbTitle, error) {
	var page struct {
		Results []tmdbTitle `json:"results"`
	}
	if err := c.get(ctx, "/search/multi", url.Values{"query": {query}, "language": {language}}, &page); err != nil {
		return nil, err
	}
	var titles []tmdbTitle
	for _, result := range page.Results {
		if (result.MediaType == kindMovie || result.MediaType == kindTV) && len(titles) < maxFoundTitles {
			titles = append(titles, result)
		}
	}
	return titles, nil
}

func (c *tmdbClient) title(ctx context.Context, ref titleRef, language string) (tmdbTitle, error) {
	extra := "videos,watch/providers"
	if ref.Kind == kindMovie {
		extra += ",credits"
	}
	var title tmdbTitle
	err := c.get(ctx, "/"+ref.Kind+"/"+strconv.FormatInt(ref.ID, 10), url.Values{"language": {language}, "append_to_response": {extra}}, &title)
	return title, err
}

func (c *tmdbClient) details(ctx context.Context, ref titleRef) (titleDetails, error) {
	germanTitle, err := c.title(ctx, ref, german)
	if err != nil {
		return titleDetails{}, err
	}
	englishTitle, err := c.title(ctx, ref, english)
	if err != nil {
		return titleDetails{}, err
	}
	about := titleDetails{
		titleSummary: germanTitle.summary(),
		Runtime:      germanTitle.runtime(),
		Rating:       germanTitle.Rating,
		German:       germanTitle.texts(),
		English:      englishTitle.texts(),
		Streaming:    streamingOn(c.services, germanTitle.Providers.Results[streamingRegion].Subscriptions),
	}
	about.People = germanTitle.people()
	about.German, about.English = about.German.or(about.English), about.English.or(about.German)
	return about, nil
}

func (t tmdbTitle) summary() titleSummary {
	date := cmp.Or(t.ReleaseDate, t.FirstAirDate)
	return titleSummary{
		Title:         cmp.Or(t.Title, t.Name),
		OriginalTitle: cmp.Or(t.OriginalTitle, t.OriginalName),
		Year:          date[:min(yearLength, len(date))],
		Poster:        t.Poster,
		People:        []string{},
	}
}

func (t tmdbTitle) people() []string {
	people := names(t.Creators)
	for _, member := range t.Credits.Crew {
		if member.Job == directorJob {
			people = append(people, member.Name)
		}
	}
	return people
}

func (t tmdbTitle) runtime() int {
	runtime := t.Runtime
	if len(t.EpisodeRuntime) > 0 {
		runtime = cmp.Or(runtime, t.EpisodeRuntime[0])
	}
	return cmp.Or(runtime, t.LastEpisode.Runtime)
}

func (t tmdbTitle) texts() titleTexts {
	summary := t.summary()
	return titleTexts{Title: summary.Title, Poster: summary.Poster, Overview: t.Overview, Genres: names(t.Genres), Trailer: t.trailer()}
}

func (t tmdbTitle) trailer() string {
	key := ""
	for _, video := range t.Videos.Results {
		if video.Site != trailerSite || video.Type != trailerVideo {
			continue
		}
		if video.Official {
			return video.Key
		}
		key = cmp.Or(key, video.Key)
	}
	return key
}

func (t titleTexts) or(other titleTexts) titleTexts {
	if len(t.Genres) == 0 {
		t.Genres = other.Genres
	}
	t.Title = cmp.Or(t.Title, other.Title)
	t.Poster = cmp.Or(t.Poster, other.Poster)
	t.Overview = cmp.Or(t.Overview, other.Overview)
	t.Trailer = cmp.Or(t.Trailer, other.Trailer)
	return t
}

func names(from []tmdbName) []string {
	names := make([]string, len(from))
	for i, each := range from {
		names[i] = each.Name
	}
	return names
}

func withUmlauts(query string) string {
	return ueAsUmlaut.ReplaceAllStringFunc(digraphs.Replace(query), strings.NewReplacer("ue", "ü", "Ue", "Ü", "UE", "Ü").Replace)
}
