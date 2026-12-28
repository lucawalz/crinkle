package web

import (
	"cmp"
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

	workPrefix     = "/works/OL"
	workSuffix     = "W"
	bookFields     = "key,title,author_name,first_publish_year,cover_i,editions,editions.title,editions.language,editions.cover_i"
	maxFoundBooks  = 8
	libraryTimeout = 5 * time.Second
	anyWordEnding  = "*"
)

var (
	errUnknownBook = errors.New("open library does not know the book")

	editionLanguages = map[string]string{inGerman: "ger", inEnglish: "eng"}
)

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

func (c *libraryClient) search(ctx context.Context, query, language string) ([]foundTitle, error) {
	words := strings.FieldsFunc(strings.ToLower(query), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsMark(r) && !unicode.IsNumber(r)
	})
	if len(words) == 0 {
		return []foundTitle{}, nil
	}
	found, err := c.find(ctx, bookTerms(words, ""), language)
	if err != nil || len(found) > 0 {
		return found, err
	}
	return c.find(ctx, bookTerms(words, anyWordEnding), language)
}

func (c *libraryClient) details(ctx context.Context, ref titleRef) (titleDetails, error) {
	german, err := c.book(ctx, ref, inGerman)
	if err != nil {
		return titleDetails{}, err
	}
	english, err := c.book(ctx, ref, inEnglish)
	if err != nil {
		return titleDetails{}, err
	}
	return titleDetails{titleSummary: german, German: german.texts(), English: english.texts()}, nil
}

func (c *libraryClient) book(ctx context.Context, ref titleRef, language string) (titleSummary, error) {
	found, err := c.find(ctx, "key:"+workPrefix+strconv.FormatInt(ref.ID, 10)+workSuffix, language)
	if err != nil {
		return titleSummary{}, err
	}
	if len(found) != 1 || found[0].titleRef != ref {
		return titleSummary{}, errUnknownBook
	}
	return found[0].titleSummary, nil
}

func (s titleSummary) texts() titleTexts {
	return titleTexts{Title: s.Title, Poster: s.Poster, Genres: []string{}}
}

func (c *libraryClient) find(ctx context.Context, terms, language string) ([]foundTitle, error) {
	var page struct {
		Books []libraryBook `json:"docs"`
	}
	query := url.Values{"q": {terms}, "lang": {language}, "limit": {strconv.Itoa(maxFoundBooks)}, "fields": {bookFields}}
	if err := getJSON(ctx, libraryTimeout, c.url+"/search.json?"+query.Encode(), "", &page); err != nil {
		return nil, err
	}
	found := []foundTitle{}
	for _, book := range page.Books {
		if id, known := book.id(); known {
			found = append(found, foundTitle{titleRef{kindBook, id}, book.summary(language)})
		}
	}
	return found, nil
}

func (b libraryBook) id() (int64, bool) {
	number, isWork := strings.CutPrefix(b.Key, workPrefix)
	id, err := strconv.ParseInt(strings.TrimSuffix(number, workSuffix), 10, 64)
	return id, isWork && err == nil && id > 0
}

func (b libraryBook) summary(language string) titleSummary {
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
		if slices.Equal(edition.Languages, []string{editionLanguages[language]}) {
			summary.Title = edition.Title
			cover = cmp.Or(edition.Cover, cover)
		} else {
			cover = cmp.Or(cover, edition.Cover)
		}
	}
	if cover > 0 {
		summary.Poster = strconv.FormatInt(cover, 10)
	}
	return summary
}

func bookTerms(words []string, lastEnding string) string {
	terms := make([]string, len(words))
	for i, word := range words {
		ending := ""
		if i == len(words)-1 {
			ending = lastEnding
		}
		terms[i] = word + ending
		if umlauts := withUmlauts(word); umlauts != word {
			terms[i] = "(" + terms[i] + " OR " + umlauts + ending + ")"
		}
	}
	return strings.Join(terms, " ")
}
