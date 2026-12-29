package web

import (
	"context"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/anthropics/anthropic-sdk-go"
	"github.com/anthropics/anthropic-sdk-go/option"
	"golang.org/x/text/runes"
	"golang.org/x/text/transform"
	"golang.org/x/text/unicode/norm"
)

const (
	unsureJar     = "unsure"
	maxIdeas      = 20
	maxIdeaTokens = 8_000
	ideasTimeout  = 90 * time.Second
)

var (
	//go:embed reading.txt
	readingRules string
	//go:embed reading.json
	readingSchema []byte

	errUnusableIdeas = errors.New("the model gave an unusable answer")

	noteLabels = map[string]map[string]string{
		inGerman: {
			"ingredients": "Zutaten", "steps": "Zubereitung", "servings": "Portionen", "start": "Start", "distance": "Strecke", "ascent": "Aufstieg",
			"duration": "Dauer", "difficulty": "Schwierigkeit", "price": "Preis", "dates": "Wann", "place": "Ort",
		},
		inEnglish: {
			"ingredients": "Ingredients", "steps": "Steps", "servings": "Servings", "start": "Start", "distance": "Distance", "ascent": "Ascent",
			"duration": "Duration", "difficulty": "Difficulty", "price": "Price", "dates": "When", "place": "Place",
		},
	}
)

type idea struct {
	Jar     string       `json:"jar"`
	Year    int          `json:"year"`
	Place   *ideaPlace   `json:"place"`
	German  *ideaWording `json:"de"`
	English *ideaWording `json:"en"`
}

type ideaWording struct {
	Title      string      `json:"title"`
	Recipe     *ideaRecipe `json:"recipe"`
	Tour       *ideaTour   `json:"tour"`
	Highlights []string    `json:"highlights"`
	Price      string      `json:"price"`
	Dates      string      `json:"dates"`
	Missing    []string    `json:"missing"`
}

type ideaPlace struct {
	Name    string `json:"name"`
	Street  string `json:"street"`
	Town    string `json:"town"`
	Country string `json:"country"`
}

type ideaRecipe struct {
	Servings    string   `json:"servings"`
	Ingredients []string `json:"ingredients"`
	Steps       []string `json:"steps"`
}

type ideaTour struct {
	Start      string `json:"start"`
	Distance   string `json:"distance"`
	Ascent     string `json:"ascent"`
	Duration   string `json:"duration"`
	Difficulty string `json:"difficulty"`
}

type ideas struct {
	NameMissing bool   `json:"name_missing"`
	Ideas       []idea `json:"ideas"`
}

func (i ideas) certain() (idea, bool) {
	if len(i.Ideas) != 1 || i.NameMissing || i.Ideas[0].Jar == unsureJar {
		return idea{}, false
	}
	return i.Ideas[0], true
}

type ideasClient struct {
	model  string
	schema map[string]any
	client anthropic.Client
}

func newIdeasClient(url, key, model string) (*ideasClient, error) {
	if url == "" {
		return nil, nil
	}
	if model == "" {
		return nil, errors.New("the model that reads shares must have a name")
	}
	c := &ideasClient{model: model, client: anthropic.NewClient(option.WithoutEnvironmentDefaults(), option.WithBaseURL(url), option.WithAPIKey(key), option.WithMaxRetries(0), option.WithRequestTimeout(ideasTimeout))}
	return c, json.Unmarshal(readingSchema, &c.schema)
}

func (c *ideasClient) find(ctx context.Context, today time.Time, from caption, screenshots [][]byte, seen video) (ideas, error) {
	told := fmt.Sprintf("Today: %s\nAccount: %s\nText:\n%s", today.Format(time.DateOnly), from.account, from.text)
	if seen.speech != "" {
		told += "\n\nSpoken in the video:\n" + seen.speech
	}
	content := append([]anthropic.ContentBlockParamUnion{anthropic.NewTextBlock(told)}, pictures(screenshots)...)
	if len(seen.frames) > 0 {
		content = append(append(content, anthropic.NewTextBlock("Still frames from the video follow.")), pictures(seen.frames)...)
	}
	answer, err := c.client.Messages.New(ctx, anthropic.MessageNewParams{
		Model:        anthropic.Model(c.model),
		MaxTokens:    maxIdeaTokens,
		System:       []anthropic.TextBlockParam{{Text: readingRules}},
		Messages:     []anthropic.MessageParam{anthropic.NewUserMessage(content...)},
		OutputConfig: anthropic.OutputConfigParam{Format: anthropic.JSONOutputFormatParam{Schema: c.schema}},
	})
	if err != nil {
		return ideas{}, err
	}
	if answer.StopReason != anthropic.StopReasonEndTurn {
		return ideas{}, fmt.Errorf("%w: it stopped with %q", errUnusableIdeas, answer.StopReason)
	}
	var text strings.Builder
	for _, block := range answer.Content {
		text.WriteString(block.Text)
	}
	return parseIdeas(text.String())
}

func pictures(images [][]byte) []anthropic.ContentBlockParamUnion {
	blocks := make([]anthropic.ContentBlockParamUnion, len(images))
	for i, image := range images {
		blocks[i] = anthropic.NewImageBlockBase64(photoType, base64.StdEncoding.EncodeToString(image))
	}
	return blocks
}

func parseIdeas(answer string) (ideas, error) {
	var found ideas
	if err := json.Unmarshal([]byte(strings.ReplaceAll(answer, `\u0000`, "")), &found); err != nil {
		return ideas{}, fmt.Errorf("%w: %w", errUnusableIdeas, err)
	}
	if len(found.Ideas) > maxIdeas {
		found.Ideas = found.Ideas[:maxIdeas]
	}
	for i := range found.Ideas {
		each := &found.Ideas[i]
		if _, known := jars[each.Jar]; !known {
			each.Jar = unsureJar
		}
		if each.German == nil || each.English == nil {
			return ideas{}, fmt.Errorf("%w: a language is missing", errUnusableIdeas)
		}
		for language, version := range each.versions(true) {
			if version.Title == "" || utf8.RuneCountInString(version.Title) > maxTitleLength || utf8.RuneCountInString(version.Text) > maxTextLength {
				return ideas{}, fmt.Errorf("%w: a field in %q has the wrong length", errUnusableIdeas, language)
			}
		}
	}
	return found, nil
}

func (i idea) versions(withPlace bool) map[string]noteVersion {
	versions := map[string]noteVersion{}
	for language, wording := range map[string]*ideaWording{inGerman: i.German, inEnglish: i.English} {
		versions[language] = noteVersion{strings.TrimSpace(wording.Title), i.text(language, wording, withPlace)}
	}
	return versions
}

func (i idea) text(language string, w *ideaWording, withPlace bool) string {
	labels := noteLabels[language]
	var parts []string
	add := func(lines ...string) {
		if text := strings.Join(filled(lines), "\n"); text != "" {
			parts = append(parts, text)
		}
	}
	labelled := func(label, value string) string {
		if strings.TrimSpace(value) == "" {
			return ""
		}
		return labels[label] + ": " + strings.TrimSpace(value)
	}
	if i.Place != nil && withPlace {
		add(labelled("place", strings.Join(filled([]string{i.Place.Name, i.Place.Street, i.Place.Town, i.Place.Country}), ", ")))
	}
	if w.Tour != nil {
		add(labelled("start", w.Tour.Start), labelled("distance", w.Tour.Distance), labelled("ascent", w.Tour.Ascent), labelled("duration", w.Tour.Duration), labelled("difficulty", w.Tour.Difficulty))
	}
	add(labelled("dates", w.Dates), labelled("price", w.Price))
	if w.Recipe != nil {
		add(labelled("servings", w.Recipe.Servings))
		if ingredients := filled(w.Recipe.Ingredients); len(ingredients) > 0 {
			add(append([]string{labels["ingredients"]}, bulleted(ingredients)...)...)
		}
		if steps := filled(w.Recipe.Steps); len(steps) > 0 {
			lines := []string{labels["steps"]}
			for number, step := range steps {
				lines = append(lines, fmt.Sprintf("%d. %s", number+1, step))
			}
			add(lines...)
		}
	}
	add(bulleted(filled(w.Highlights))...)
	return strings.Join(parts, "\n\n")
}

func filled(lines []string) []string {
	var kept []string
	for _, line := range lines {
		if line = strings.TrimSpace(line); line != "" {
			kept = append(kept, line)
		}
	}
	return kept
}

func bulleted(lines []string) []string {
	points := make([]string, len(lines))
	for i, line := range lines {
		points[i] = "– " + line
	}
	return points
}

func plain(text string) string {
	bare, _, err := transform.String(transform.Chain(norm.NFD, runes.Remove(runes.In(unicode.Mn)), norm.NFC), strings.ToLower(text))
	if err != nil {
		return strings.ToLower(text)
	}
	return strings.Join(strings.FieldsFunc(bare, func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsNumber(r) }), " ")
}
