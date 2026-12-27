package web

import (
	"context"
	"errors"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
)

const (
	kindBook = "book"

	workPrefix        = "/works/OL"
	workSuffix        = "W"
	germanEdition     = "ger"
	germanFirst       = "de"
	bookFields        = "key,title,author_name,first_publish_year,cover_i,editions,editions.title,editions.language,editions.cover_i"
	maxFoundBooks     = 8
	bookSearchTimeout = 8 * time.Second
	bookTimeout       = 5 * time.Second
	anyWordEnding     = "*"
	anyOfSpellings    = ") OR ("
)

var errUnknownBook = errors.New("open library does not know the book")

type libraryClient struct{ url string }

type libraryEdition struct {
	Title     string   `json:"title"`
	Languages []string `json:"language"`
	Cover     int64    `json:"cover_i"`
}

type libraryBook struct {
	Key      string   `json:"key"`
	Title    string   `json:"title"`
	Authors  []string `json:"author_name"`
	Year     int      `json:"first_publish_year"`
	Cover    int64    `json:"cover_i"`
	Editions struct {
		Best []libraryEdition `json:"docs"`
	} `json:"editions"`
}

func (c *libraryClient) search(ctx context.Context, query string) ([]foundTitle, error) {
	spellings := bookSpellings(query)
	if len(spellings) == 0 {
		return []foundTitle{}, nil
	}
	found, err := c.find(ctx, "("+strings.Join(spellings, anyOfSpellings)+")", bookSearchTimeout)
	if err != nil || len(found) > 0 {
		return found, err
	}
	return c.find(ctx, "("+strings.Join(spellings, anyWordEnding+anyOfSpellings)+anyWordEnding+")", bookTimeout)
}

func (c *libraryClient) details(ctx context.Context, ref titleRef) (titleDetails, error) {
	key := workPrefix + strconv.FormatInt(ref.ID, 10) + workSuffix
	found, err := c.find(ctx, "key:"+key, bookTimeout)
	if err != nil {
		return titleDetails{}, err
	}
	if len(found) != 1 || found[0].titleRef != ref {
		return titleDetails{}, errUnknownBook
	}
	noTexts := titleTexts{Genres: []string{}}
	return titleDetails{titleSummary: found[0].titleSummary, German: noTexts, English: noTexts}, nil
}

func (c *libraryClient) find(ctx context.Context, terms string, timeout time.Duration) ([]foundTitle, error) {
	var page struct {
		Books []libraryBook `json:"docs"`
	}
	query := url.Values{"q": {terms}, "lang": {germanFirst}, "limit": {strconv.Itoa(maxFoundBooks)}, "fields": {bookFields}}
	if err := getJSON(ctx, timeout, c.url+"/search.json?"+query.Encode(), "", &page); err != nil {
		return nil, err
	}
	found := []foundTitle{}
	for _, book := range page.Books {
		if id, known := book.id(); known {
			found = append(found, foundTitle{titleRef{kindBook, id}, book.summary()})
		}
	}
	return found, nil
}

func (b libraryBook) id() (int64, bool) {
	number, isWork := strings.CutPrefix(b.Key, workPrefix)
	id, err := strconv.ParseInt(strings.TrimSuffix(number, workSuffix), 10, 64)
	return id, isWork && err == nil && id > 0
}

func (b libraryBook) summary() titleSummary {
	summary := titleSummary{OriginalTitle: b.Title, People: b.Authors}
	if summary.People == nil {
		summary.People = []string{}
	}
	if b.Year > 0 {
		summary.Year = strconv.Itoa(b.Year)
	}
	cover := b.Cover
	if len(b.Editions.Best) > 0 {
		edition := b.Editions.Best[0]
		if slices.Contains(edition.Languages, germanEdition) {
			summary.Title = edition.Title
		}
		if edition.Cover > 0 {
			cover = edition.Cover
		}
	}
	if cover > 0 {
		summary.Poster = strconv.FormatInt(cover, 10)
	}
	return summary
}

func bookSpellings(query string) []string {
	words := strings.Join(strings.FieldsFunc(strings.ToLower(query), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsMark(r) && !unicode.IsNumber(r)
	}), " ")
	if words == "" {
		return nil
	}
	return slices.Compact([]string{words, withUmlauts(words)})
}
