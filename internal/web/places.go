package web

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

const (
	maxLatitude        = 90
	maxLongitude       = 180
	maxPlaceNameLength = 200

	pointLength        = 2
	placesTimeout      = 5 * time.Second
	refreshPlacesAfter = 25 * 24 * time.Hour
	keepPlacesFor      = 29 * 24 * time.Hour
)

var (
	placeLanguages = []string{"de", "en"}
	googlePlaceID  = regexp.MustCompile(`^[A-Za-z0-9_-]{1,500}$`)
)

type place struct {
	Name      string   `json:"name"`
	Latitude  *float64 `json:"latitude"`
	Longitude *float64 `json:"longitude"`
	GoogleID  *string  `json:"googleId,omitempty"`
}

type foundPlace struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Area string `json:"area"`
}

type location struct {
	GoogleID  string  `json:"googleId"`
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
}

type placesClient struct {
	url string
	key string
}

type googleText struct {
	Text string `json:"text"`
}

type statusError struct {
	code    int
	message string
}

func (e statusError) Error() string { return e.message }

func (p place) validate() error {
	if p.Latitude == nil || p.Longitude == nil || strings.TrimSpace(p.Name) == "" || strings.Contains(p.Name, nullCharacter) {
		return errInvalidNote
	}
	if !onEarth(*p.Latitude, *p.Longitude) || p.GoogleID != nil && !googlePlaceID.MatchString(*p.GoogleID) {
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

func (p *place) columns() (name *string, latitude, longitude *float64, googleID *string) {
	if p == nil {
		return nil, nil, nil, nil
	}
	return &p.Name, p.Latitude, p.Longitude, p.GoogleID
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
	found, err := s.places.search(r.Context(), query, language)
	if err != nil {
		refusePlaces(w, r, "searching for places failed", err)
		return
	}
	writeJSON(w, http.StatusOK, found)
}

func (s *server) locatePlace(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !googlePlaceID.MatchString(id) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid place"})
		return
	}
	at, err := s.places.locate(r.Context(), id)
	if err != nil {
		refusePlaces(w, r, "locating a place failed", err)
		return
	}
	writeJSON(w, http.StatusOK, at)
}

func refusePlaces(w http.ResponseWriter, r *http.Request, message string, err error) {
	slog.WarnContext(r.Context(), message, "error", err)
	writeJSON(w, http.StatusBadGateway, map[string]string{"error": "places unavailable"})
}

func (c *placesClient) search(ctx context.Context, query, language string) ([]foundPlace, error) {
	content, err := json.Marshal(map[string]string{"input": query, "languageCode": language})
	if err != nil {
		return nil, err
	}
	var answer struct {
		Suggestions []struct {
			Place struct {
				ID     string `json:"placeId"`
				Format struct {
					Main      googleText `json:"mainText"`
					Secondary googleText `json:"secondaryText"`
				} `json:"structuredFormat"`
			} `json:"placePrediction"`
		} `json:"suggestions"`
	}
	fields := "suggestions.placePrediction.placeId,suggestions.placePrediction.structuredFormat"
	if err := c.fetch(ctx, http.MethodPost, "/v1/places:autocomplete", fields, content, &answer); err != nil {
		return nil, err
	}
	found := []foundPlace{}
	for _, each := range answer.Suggestions {
		if each.Place.ID != "" {
			found = append(found, foundPlace{each.Place.ID, each.Place.Format.Main.Text, each.Place.Format.Secondary.Text})
		}
	}
	return found, nil
}

func (c *placesClient) locate(ctx context.Context, id string) (location, error) {
	var answer struct {
		ID       string `json:"id"`
		Location *struct {
			Latitude  float64 `json:"latitude"`
			Longitude float64 `json:"longitude"`
		} `json:"location"`
	}
	if err := c.fetch(ctx, http.MethodGet, "/v1/places/"+id, "id,location", nil, &answer); err != nil {
		return location{}, err
	}
	if answer.Location == nil {
		return location{}, errors.New("google knows no location for a place")
	}
	return location{cmp.Or(answer.ID, id), answer.Location.Latitude, answer.Location.Longitude}, nil
}

func (c *placesClient) fetch(ctx context.Context, method, path, fields string, content []byte, into any) error {
	ctx, cancel := context.WithTimeout(ctx, placesTimeout)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, method, c.url+path, bytes.NewReader(content))
	if err != nil {
		return err
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Goog-Api-Key", c.key)
	request.Header.Set("X-Goog-FieldMask", fields)
	return fetchJSON(request, into)
}

func (s *server) refreshPlaces(ctx context.Context) error {
	rows, _ := s.pool.Query(ctx, `SELECT DISTINCT google_place_id FROM notes WHERE located_at <= $1`, s.config.Now().Add(-refreshPlacesAfter))
	ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	var failures []error
	for _, id := range ids {
		failures = append(failures, s.refreshPlace(ctx, id))
	}
	_, err = s.pool.Exec(ctx, `UPDATE notes SET latitude = NULL, longitude = NULL WHERE located_at <= $1`, s.config.Now().Add(-keepPlacesFor))
	return errors.Join(append(failures, err)...)
}

func (s *server) refreshPlace(ctx context.Context, id string) error {
	at, err := s.places.locate(ctx, id)
	var refused statusError
	if errors.As(err, &refused) && refused.code == http.StatusNotFound {
		_, err = s.pool.Exec(ctx, `
			UPDATE notes SET place_name = NULL, latitude = NULL, longitude = NULL, google_place_id = NULL, located_at = NULL
			WHERE google_place_id = $1`, id)
		return err
	}
	if err != nil {
		return err
	}
	_, err = s.pool.Exec(ctx, `UPDATE notes SET google_place_id = $2, latitude = $3, longitude = $4, located_at = $5 WHERE google_place_id = $1`,
		id, at.GoogleID, at.Latitude, at.Longitude, s.config.Now())
	return err
}
