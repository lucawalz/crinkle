package web

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"time"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

const (
	captionTimeout   = 15 * time.Second
	maxCaptionPage   = 5 << 20
	captionUserAgent = "Mozilla/5.0"

	captionClass         = "Caption"
	captionAccountClass  = "CaptionUsername"
	captionCommentsClass = "CaptionComments"
)

type caption struct{ account, text string }

type captionClient struct {
	url    string
	client http.Client
}

func newCaptionClient(url string) *captionClient {
	return &captionClient{url: url, client: http.Client{Timeout: captionTimeout, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

func (c *captionClient) find(ctx context.Context, reel string) (caption, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, c.url+"/reel/"+reel+"/embed/captioned/", nil)
	if err != nil {
		return caption{}, err
	}
	request.Header.Set("User-Agent", captionUserAgent)
	response, err := c.client.Do(request)
	if err != nil {
		return caption{}, err
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode == http.StatusTooManyRequests || response.StatusCode >= http.StatusInternalServerError {
		return caption{}, fmt.Errorf("instagram answered %d", response.StatusCode)
	}
	if response.StatusCode != http.StatusOK {
		return caption{}, nil
	}
	page, err := html.Parse(io.LimitReader(response.Body, maxCaptionPage))
	if err != nil {
		return caption{}, err
	}
	return captionOf(page), nil
}

func captionOf(page *html.Node) caption {
	var found caption
	for node := range page.Descendants() {
		if node.DataAtom == atom.Div && hasClass(node, captionClass) {
			var text strings.Builder
			for part := range node.ChildNodes() {
				switch {
				case hasClass(part, captionAccountClass):
					found.account = strings.TrimSpace(textOf(part))
				case !hasClass(part, captionCommentsClass):
					text.WriteString(textOf(part))
				}
			}
			found.text = strings.TrimSpace(text.String())
			return found
		}
	}
	return found
}

func hasClass(node *html.Node, class string) bool {
	return slices.ContainsFunc(node.Attr, func(attribute html.Attribute) bool {
		return attribute.Key == "class" && slices.Contains(strings.Fields(attribute.Val), class)
	})
}

func textOf(node *html.Node) string {
	if node.Type == html.TextNode {
		return node.Data
	}
	if node.DataAtom == atom.Br {
		return "\n"
	}
	var text strings.Builder
	for child := range node.ChildNodes() {
		text.WriteString(textOf(child))
	}
	return text.String()
}
