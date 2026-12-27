package web

import (
	"cmp"
	"context"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	maxLatitude        = 90
	maxLongitude       = 180
	maxPlaceNameLength = 200

	maxFoundPlaces   = 6
	maxPlaceSearches = 1000
	placesTimeout    = 5 * time.Second
	pointLength      = 2
)

var placeLanguages = []string{"de", "en"}

type place struct {
	Name      string   `json:"name"`
	Latitude  *float64 `json:"latitude"`
	Longitude *float64 `json:"longitude"`
}

type foundPlace struct {
	place
	Town    string `json:"town"`
	Country string `json:"country"`
}

type photonClient struct {
	url string

	mu    sync.Mutex
	known map[string][]foundPlace
}

type photonPlace struct {
	Geometry struct {
		Coordinates []float64 `json:"coordinates"`
	} `json:"geometry"`
	Properties struct {
		Name        string `json:"name"`
		Street      string `json:"street"`
		HouseNumber string `json:"housenumber"`
		City        string `json:"city"`
		County      string `json:"county"`
		State       string `json:"state"`
		Country     string `json:"country"`
	} `json:"properties"`
}

func (p place) validate() error {
	if p.Latitude == nil || p.Longitude == nil || strings.TrimSpace(p.Name) == "" || strings.Contains(p.Name, nullCharacter) {
		return errInvalidNote
	}
	if !onEarth(*p.Latitude, *p.Longitude) {
		return errInvalidNote
	}
	if utf8.RuneCountInString(p.Name) > maxPlaceNameLength {
		return errNoteTooLong
	}
	return nil
}

func onEarth(latitude, longitude float64) bool {
	return max(latitude, -latitude) <= maxLatitude && max(longitude, -longitude) <= maxLongitude
}

func (p *place) columns() (name *string, latitude, longitude *float64) {
	if p == nil {
		return nil, nil, nil
	}
	return &p.Name, p.Latitude, p.Longitude
}

func (s *server) searchPlaces(w http.ResponseWriter, r *http.Request) {
	query, language := strings.TrimSpace(r.URL.Query().Get("query")), r.URL.Query().Get("language")
	if utf8.RuneCountInString(query) > maxPlaceNameLength {
		refuseNote(w, errNoteTooLong)
		return
	}
	if !slices.Contains(placeLanguages, language) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "unknown language"})
		return
	}
	if query == "" {
		writeJSON(w, http.StatusOK, []foundPlace{})
		return
	}
	found, err := s.photon.search(r.Context(), query, language)
	if err != nil {
		slog.WarnContext(r.Context(), "searching for places failed", "error", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "places unavailable"})
		return
	}
	writeJSON(w, http.StatusOK, found)
}

func (c *photonClient) search(ctx context.Context, query, language string) ([]foundPlace, error) {
	address := c.url + "/api?" + url.Values{
		"q": {strings.ToLower(query)}, "lang": {language}, "limit": {strconv.Itoa(maxFoundPlaces)},
	}.Encode()
	c.mu.Lock()
	known, repeated := c.known[address]
	c.mu.Unlock()
	if repeated {
		return known, nil
	}
	var answer struct {
		Places []photonPlace `json:"features"`
	}
	if err := getJSON(ctx, placesTimeout, address, "", &answer); err != nil {
		return nil, err
	}
	found := []foundPlace{}
	for _, each := range answer.Places {
		if candidate := each.found(); candidate.validate() == nil && !slices.ContainsFunc(found, candidate.sameAs) {
			found = append(found, candidate)
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.known == nil || len(c.known) >= maxPlaceSearches {
		c.known = map[string][]foundPlace{}
	}
	c.known[address] = found
	return found, nil
}

func (p foundPlace) sameAs(other foundPlace) bool {
	return p.Name == other.Name && *p.Latitude == *other.Latitude && *p.Longitude == *other.Longitude
}

func (p photonPlace) found() foundPlace {
	about := p.Properties
	found := foundPlace{
		place:   place{Name: cmp.Or(about.Name, strings.TrimSpace(about.Street+" "+about.HouseNumber))},
		Town:    cmp.Or(about.City, about.County, about.State),
		Country: about.Country,
	}
	if len(p.Geometry.Coordinates) == pointLength {
		found.Longitude, found.Latitude = &p.Geometry.Coordinates[0], &p.Geometry.Coordinates[1]
	}
	return found
}
